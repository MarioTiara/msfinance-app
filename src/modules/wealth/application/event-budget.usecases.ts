import type { EventBudgetRepository } from "@/modules/wealth/domain/event-budget.repository";
import {
  aggregateEventBudgetRealization,
  validateEventBudgetRules,
} from "@/modules/wealth/domain/event-budget.rules";
import {
  toEventBudgetRealizationDto,
  type CreateEventBudgetDto,
  type EventBudgetRealizationDto,
  type ListEventBudgetsQueryDto,
  type UpdateEventBudgetDto,
} from "@/modules/wealth/interface/event-budget.dto";
import {
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

export interface ListEventBudgetsResult {
  items: EventBudgetRealizationDto[];
  meta: {
    total: number;
    totalPlanned: string;
    totalActual: string;
    totalRemainingBalance: string;
  };
}

export class ListEventBudgetsUseCase {
  constructor(private readonly repository: EventBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListEventBudgetsQueryDto,
  ): Promise<ListEventBudgetsResult> {
    requireMenuAccess(ctx, "wealth");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);

    const budgets = await this.repository.list(ctx.householdId, {
      status: query?.status,
      includeArchived: query?.includeArchived ?? false,
    });

    const expenses = await this.repository.listExpensesForEventBudgets(
      ctx.householdId,
      budgets.map((b) => b.id),
      visibleMemberIds,
    );

    let totalPlanned = Money.zero();
    let totalActual = Money.zero();

    const items = budgets.map((budget) => {
      const summary = aggregateEventBudgetRealization(budget, expenses);
      totalPlanned = totalPlanned.add(summary.totals.totalPlanned);
      totalActual = totalActual.add(summary.totals.totalActual);
      return toEventBudgetRealizationDto(summary);
    });

    return {
      items,
      meta: {
        total: items.length,
        totalPlanned: totalPlanned.toDecimalString(),
        totalActual: totalActual.toDecimalString(),
        totalRemainingBalance: totalPlanned
          .subtract(totalActual)
          .toDecimalString(),
      },
    };
  }
}

export class GetEventBudgetUseCase {
  constructor(private readonly repository: EventBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    eventBudgetId: string,
  ): Promise<EventBudgetRealizationDto> {
    requireMenuAccess(ctx, "wealth");

    const budget = await this.repository.findById(
      ctx.householdId,
      eventBudgetId,
    );
    if (!budget) {
      throw new NotFoundError(
        "Event budget not found",
        "EVENT_BUDGET_NOT_FOUND",
      );
    }

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const expenses = await this.repository.listExpensesForEventBudgets(
      ctx.householdId,
      [budget.id],
      visibleMemberIds,
    );

    return toEventBudgetRealizationDto(
      aggregateEventBudgetRealization(budget, expenses),
    );
  }
}

export class CreateEventBudgetUseCase {
  constructor(private readonly repository: EventBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateEventBudgetDto,
  ): Promise<EventBudgetRealizationDto> {
    requireMenuAccess(ctx, "wealth");

    validateEventBudgetRules({
      startDate: input.startDate,
      endDate: input.endDate,
      items: input.items,
    });

    const created = await this.repository.create(ctx.householdId, {
      name: input.name.trim(),
      fundingSourceNote: input.fundingSourceNote,
      startDate: input.startDate,
      endDate: input.endDate,
      items: input.items.map((item) => ({
        itemName: item.itemName.trim(),
        plannedAmount: item.plannedAmount,
        note: item.note,
      })),
    });

    return toEventBudgetRealizationDto(
      aggregateEventBudgetRealization(created, []),
    );
  }
}

export class UpdateEventBudgetUseCase {
  constructor(private readonly repository: EventBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    eventBudgetId: string,
    input: UpdateEventBudgetDto,
  ): Promise<EventBudgetRealizationDto> {
    requireMenuAccess(ctx, "wealth");

    const existing = await this.repository.findById(
      ctx.householdId,
      eventBudgetId,
    );
    if (!existing) {
      throw new NotFoundError(
        "Event budget not found",
        "EVENT_BUDGET_NOT_FOUND",
      );
    }

    const nextStart =
      input.startDate !== undefined ? input.startDate : existing.startDate;
    const nextEnd =
      input.endDate !== undefined ? input.endDate : existing.endDate;

    validateEventBudgetRules({
      startDate: nextStart,
      endDate: nextEnd,
      items: input.items,
    });

    const updated = await this.repository.update(
      ctx.householdId,
      eventBudgetId,
      {
        name: input.name?.trim(),
        fundingSourceNote: input.fundingSourceNote,
        status: input.status,
        startDate: input.startDate,
        endDate: input.endDate,
        items: input.items?.map((item) => ({
          id: item.id,
          itemName: item.itemName.trim(),
          plannedAmount: item.plannedAmount,
          note: item.note,
        })),
      },
    );

    if (!updated) {
      throw new NotFoundError(
        "Event budget not found",
        "EVENT_BUDGET_NOT_FOUND",
      );
    }

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const expenses = await this.repository.listExpensesForEventBudgets(
      ctx.householdId,
      [updated.id],
      visibleMemberIds,
    );

    return toEventBudgetRealizationDto(
      aggregateEventBudgetRealization(updated, expenses),
    );
  }
}

export class DeleteEventBudgetUseCase {
  constructor(private readonly repository: EventBudgetRepository) {}

  public async execute(
    ctx: TenantContext,
    eventBudgetId: string,
  ): Promise<{ deleted: true; id: string }> {
    requireMenuAccess(ctx, "wealth");

    const deleted = await this.repository.delete(
      ctx.householdId,
      eventBudgetId,
    );
    if (!deleted) {
      throw new NotFoundError(
        "Event budget not found",
        "EVENT_BUDGET_NOT_FOUND",
      );
    }

    return { deleted: true, id: eventBudgetId };
  }
}
