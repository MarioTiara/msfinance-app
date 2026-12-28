import type { MonthlyBudgetRepository } from "@/modules/budgeting/domain/monthly-budget.repository";
import {
  aggregateMonthlyBudgetRealization,
  assertValidPeriodYm,
  buildCarryoverItems,
} from "@/modules/budgeting/domain/monthly-budget.rules";
import {
  toMonthlyBudgetRealizationDto,
  type BudgetItemInputDto,
  type MonthlyBudgetRealizationDto,
  type PutMonthlyBudgetDto,
  type UpsertBudgetItemsDto,
} from "@/modules/budgeting/interface/monthly-budget.dto";
import {
  getAllowedCategoryIds,
  getVisibleMemberIds,
  requireMenuAccess,
  requireUnrestrictedBudgetWrite,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError, ValidationError } from "@/shared/domain/errors";

async function validateBudgetExpenseCategories(
  repository: MonthlyBudgetRepository,
  householdId: string,
  items: readonly BudgetItemInputDto[],
): Promise<void> {
  if (items.length === 0) {
    return;
  }

  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.categoryId)) {
      throw new ValidationError(
        `Duplicate categoryId "${item.categoryId}" in budget items`,
        [{ field: "items", message: "Duplicate categoryId is not allowed" }],
        "DUPLICATE_BUDGET_CATEGORY",
      );
    }
    seen.add(item.categoryId);
  }

  const categoryIds = Array.from(seen);
  const categories = await repository.findCategoriesByIds(
    householdId,
    categoryIds,
  );
  const byId = new Map(categories.map((c) => [c.id, c]));

  for (const categoryId of categoryIds) {
    const cat = byId.get(categoryId);
    if (!cat) {
      throw new ValidationError(
        `Category "${categoryId}" does not exist in your household`,
        [{ field: "items", message: `Unknown categoryId: ${categoryId}` }],
        "CATEGORY_NOT_FOUND",
      );
    }
    if (cat.type !== "EXPENSE") {
      throw new ValidationError(
        `Category "${categoryId}" must be an EXPENSE category to be budgeted`,
        [{ field: "items", message: "Only EXPENSE categories can be budgeted" }],
        "CATEGORY_TYPE_MISMATCH",
      );
    }
    if (!cat.isActive) {
      throw new ValidationError(
        `Category "${categoryId}" is archived and cannot be added to a budget`,
        [
          {
            field: "items",
            message: "Archived categories cannot be budgeted",
          },
        ],
        "CATEGORY_ARCHIVED",
      );
    }
  }
}

async function buildRealizationDto(
  repository: MonthlyBudgetRepository,
  ctx: TenantContext,
  periodYm: string,
  budget: Awaited<ReturnType<MonthlyBudgetRepository["findByPeriod"]>>,
): Promise<MonthlyBudgetRealizationDto> {
  const visibleMemberIds =
    ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
  const allowedCategoryIds = getAllowedCategoryIds(ctx);

  const scopedBudget =
    budget !== null && allowedCategoryIds !== null
      ? {
          ...budget,
          items: budget.items.filter((item) =>
            allowedCategoryIds.includes(item.categoryId),
          ),
        }
      : budget;

  const expenses = await repository.listExpensesForPeriod(
    ctx.householdId,
    periodYm,
    visibleMemberIds,
    allowedCategoryIds ?? undefined,
  );

  const summary = aggregateMonthlyBudgetRealization({
    householdId: ctx.householdId,
    periodYm,
    budget: scopedBudget,
    expenses,
  });

  return toMonthlyBudgetRealizationDto(summary);
}

export class GetMonthlyBudgetUseCase {
  constructor(private readonly budgetRepository: MonthlyBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    periodYm: string,
  ): Promise<MonthlyBudgetRealizationDto> {
    requireMenuAccess(ctx, "budgets");
    assertValidPeriodYm(periodYm);

    // Zero-Friction Auto-Carryover: lazily clones prior month's active categories if needed
    const budget = await this.budgetRepository.ensureBudgetWithAutoCarryover(
      ctx.householdId,
      periodYm,
    );

    return buildRealizationDto(this.budgetRepository, ctx, periodYm, budget);
  }
}

export class PutMonthlyBudgetUseCase {
  constructor(private readonly budgetRepository: MonthlyBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    periodYm: string,
    input: PutMonthlyBudgetDto,
  ): Promise<MonthlyBudgetRealizationDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);
    assertValidPeriodYm(periodYm);

    await validateBudgetExpenseCategories(
      this.budgetRepository,
      ctx.householdId,
      input.items,
    );

    const budget = await this.budgetRepository.replaceBudgetItems(
      ctx.householdId,
      periodYm,
      input.items,
    );

    return buildRealizationDto(this.budgetRepository, ctx, periodYm, budget);
  }
}

export class UpsertMonthlyBudgetItemsUseCase {
  constructor(private readonly budgetRepository: MonthlyBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    periodYm: string,
    input: UpsertBudgetItemsDto,
  ): Promise<MonthlyBudgetRealizationDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);
    assertValidPeriodYm(periodYm);

    await validateBudgetExpenseCategories(
      this.budgetRepository,
      ctx.householdId,
      input.items,
    );

    // If budget does not yet exist, carry over active items from previous month before upserting
    const existing = await this.budgetRepository.findByPeriod(
      ctx.householdId,
      periodYm,
    );
    let carryoverIfNew:
      | {
          sourcePeriodYm: string | null;
          items: ReturnType<typeof buildCarryoverItems>;
        }
      | undefined;

    if (!existing) {
      const prev = await this.budgetRepository.findLatestBeforePeriod(
        ctx.householdId,
        periodYm,
      );
      if (prev) {
        carryoverIfNew = {
          sourcePeriodYm: prev.periodYm,
          items: buildCarryoverItems(prev.items),
        };
      }
    }

    const budget = await this.budgetRepository.upsertBudgetItems(
      ctx.householdId,
      periodYm,
      input.items,
      carryoverIfNew,
    );

    return buildRealizationDto(this.budgetRepository, ctx, periodYm, budget);
  }
}

export class RemoveMonthlyBudgetItemUseCase {
  constructor(private readonly budgetRepository: MonthlyBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    periodYm: string,
    categoryId: string,
  ): Promise<MonthlyBudgetRealizationDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);
    assertValidPeriodYm(periodYm);

    // Ensure Auto-Carryover ran before removing an item from a new month
    await this.budgetRepository.ensureBudgetWithAutoCarryover(
      ctx.householdId,
      periodYm,
    );

    const updated = await this.budgetRepository.removeBudgetItem(
      ctx.householdId,
      periodYm,
      categoryId,
    );

    if (!updated) {
      throw new NotFoundError(
        "Budget item not found for this month",
        "BUDGET_ITEM_NOT_FOUND",
      );
    }

    return buildRealizationDto(this.budgetRepository, ctx, periodYm, updated);
  }
}
