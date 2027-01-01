import { Prisma } from "@prisma/client";
import type {
  BudgetExpenseEntry,
  MonthlyBudgetEntity,
  MonthlyBudgetItemEntity,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import type {
  BudgetCategoryValidationRecord,
  MonthlyBudgetRepository,
  UpsertBudgetItemInput,
} from "@/modules/budgeting/domain/monthly-budget.repository";
import {
  buildCarryoverItems,
  type CarryoverItemPlan,
} from "@/modules/budgeting/domain/monthly-budget.rules";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

type PrismaBudgetWithItems = Prisma.MonthlyBudgetGetPayload<{
  include: {
    items: {
      include: {
        category: true;
      };
    };
  };
}>;

const BUDGET_INCLUDE = {
  items: {
    include: {
      category: true,
    },
    orderBy: [{ category: { parentId: "asc" } }, { category: { name: "asc" } }],
  },
} satisfies Prisma.MonthlyBudgetInclude;

function mapBudgetItem(
  row: PrismaBudgetWithItems["items"][number],
): MonthlyBudgetItemEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    budgetId: row.budgetId,
    categoryId: row.categoryId,
    categoryName: row.category.name,
    parentCategoryId: row.category.parentId,
    categoryIsActive: row.category.isActive,
    isSinkingFund: row.category.isSinkingFund,
    plannedAmount: Money.fromDecimalLike(row.plannedAmount),
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapBudget(row: PrismaBudgetWithItems): MonthlyBudgetEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    periodYm: row.periodYm,
    sourcePeriodYm: row.sourcePeriodYm,
    items: row.items.map(mapBudgetItem),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Transaction-scoped lazy Auto-Carryover helper usable inside any ACID
 * `prisma.$transaction` (both Budget queries and Ledger expense orchestration).
 */
export async function ensureMonthlyBudgetAutoCarryoverTx(
  tx: PrismaTransactionClient,
  householdId: string,
  periodYm: string,
): Promise<MonthlyBudgetEntity | null> {
  const existing = await tx.monthlyBudget.findFirst({
    where: { householdId, periodYm },
    include: BUDGET_INCLUDE,
  });

  if (existing) {
    return mapBudget(existing);
  }

  const previous = await tx.monthlyBudget.findFirst({
    where: {
      householdId,
      periodYm: { lt: periodYm },
    },
    orderBy: { periodYm: "desc" },
    include: BUDGET_INCLUDE,
  });

  if (!previous) {
    return null;
  }

  const carryoverItems = buildCarryoverItems(mapBudget(previous).items);

  try {
    const created = await tx.monthlyBudget.create({
      data: {
        householdId,
        periodYm,
        sourcePeriodYm: previous.periodYm,
        items: {
          create: carryoverItems.map((item) => ({
            householdId,
            categoryId: item.categoryId,
            plannedAmount: item.plannedAmount.toDecimalString(),
            note: item.note,
          })),
        },
      },
      include: BUDGET_INCLUDE,
    });

    return mapBudget(created);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const concurrent = await tx.monthlyBudget.findFirst({
        where: { householdId, periodYm },
        include: BUDGET_INCLUDE,
      });
      return concurrent ? mapBudget(concurrent) : null;
    }
    throw error;
  }
}

export class PrismaMonthlyBudgetRepository implements MonthlyBudgetRepository {
  public async findByPeriod(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null> {
    const row = await prisma.monthlyBudget.findFirst({
      where: { householdId, periodYm },
      include: BUDGET_INCLUDE,
    });
    return row ? mapBudget(row) : null;
  }

  public async findLatestBeforePeriod(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null> {
    const row = await prisma.monthlyBudget.findFirst({
      where: {
        householdId,
        periodYm: { lt: periodYm },
      },
      orderBy: { periodYm: "desc" },
      include: BUDGET_INCLUDE,
    });
    return row ? mapBudget(row) : null;
  }

  public async ensureBudgetWithAutoCarryover(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null> {
    return prisma.$transaction((tx) =>
      ensureMonthlyBudgetAutoCarryoverTx(tx, householdId, periodYm),
    );
  }

  public async replaceBudgetItems(
    householdId: string,
    periodYm: string,
    items: readonly UpsertBudgetItemInput[],
  ): Promise<MonthlyBudgetEntity> {
    return prisma.$transaction(async (tx) => {
      let budget = await tx.monthlyBudget.findFirst({
        where: { householdId, periodYm },
      });

      if (!budget) {
        budget = await tx.monthlyBudget.create({
          data: {
            householdId,
            periodYm,
            sourcePeriodYm: null,
          },
        });
      }

      await tx.monthlyBudgetItem.deleteMany({
        where: {
          householdId,
          budgetId: budget.id,
        },
      });

      if (items.length > 0) {
        await tx.monthlyBudgetItem.createMany({
          data: items.map((item) => ({
            householdId,
            budgetId: budget.id,
            categoryId: item.categoryId,
            plannedAmount: item.plannedAmount.toDecimalString(),
            note: item.note,
          })),
        });
      }

      const reloaded = await tx.monthlyBudget.findFirstOrThrow({
        where: { id: budget.id, householdId },
        include: BUDGET_INCLUDE,
      });

      return mapBudget(reloaded);
    });
  }

  public async upsertBudgetItems(
    householdId: string,
    periodYm: string,
    items: readonly UpsertBudgetItemInput[],
    carryoverItemsIfNew?: {
      sourcePeriodYm: string | null;
      items: readonly CarryoverItemPlan[];
    },
  ): Promise<MonthlyBudgetEntity> {
    return prisma.$transaction(async (tx) => {
      let budget = await tx.monthlyBudget.findFirst({
        where: { householdId, periodYm },
      });

      if (!budget) {
        budget = await tx.monthlyBudget.create({
          data: {
            householdId,
            periodYm,
            sourcePeriodYm: carryoverItemsIfNew?.sourcePeriodYm ?? null,
            ...(carryoverItemsIfNew && carryoverItemsIfNew.items.length > 0
              ? {
                  items: {
                    create: carryoverItemsIfNew.items.map((item) => ({
                      householdId,
                      categoryId: item.categoryId,
                      plannedAmount: item.plannedAmount.toDecimalString(),
                      note: item.note,
                    })),
                  },
                }
              : {}),
          },
        });
      }

      for (const item of items) {
        const updated = await tx.monthlyBudgetItem.updateMany({
          where: {
            householdId,
            budgetId: budget.id,
            categoryId: item.categoryId,
          },
          data: {
            plannedAmount: item.plannedAmount.toDecimalString(),
            note: item.note,
          },
        });

        if (updated.count === 0) {
          await tx.monthlyBudgetItem.create({
            data: {
              householdId,
              budgetId: budget.id,
              categoryId: item.categoryId,
              plannedAmount: item.plannedAmount.toDecimalString(),
              note: item.note,
            },
          });
        }
      }

      const reloaded = await tx.monthlyBudget.findFirstOrThrow({
        where: { id: budget.id, householdId },
        include: BUDGET_INCLUDE,
      });

      return mapBudget(reloaded);
    });
  }

  public async removeBudgetItem(
    householdId: string,
    periodYm: string,
    categoryId: string,
  ): Promise<MonthlyBudgetEntity | null> {
    return prisma.$transaction(async (tx) => {
      const budget = await tx.monthlyBudget.findFirst({
        where: { householdId, periodYm },
      });

      if (!budget) {
        return null;
      }

      const deleted = await tx.monthlyBudgetItem.deleteMany({
        where: {
          householdId,
          budgetId: budget.id,
          categoryId,
        },
      });

      if (deleted.count === 0) {
        return null;
      }

      const reloaded = await tx.monthlyBudget.findFirstOrThrow({
        where: { id: budget.id, householdId },
        include: BUDGET_INCLUDE,
      });

      return mapBudget(reloaded);
    });
  }

  public async findCategoriesByIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<BudgetCategoryValidationRecord[]> {
    if (categoryIds.length === 0) {
      return [];
    }

    const rows = await prisma.category.findMany({
      where: {
        householdId,
        id: { in: [...categoryIds] },
      },
      select: {
        id: true,
        type: true,
        isActive: true,
      },
    });

    return rows;
  }

  public async listExpensesForPeriod(
    householdId: string,
    periodYm: string,
    visibleMemberIds?: readonly string[],
    allowedCategoryIds?: readonly string[],
  ): Promise<BudgetExpenseEntry[]> {
    if (allowedCategoryIds !== undefined && allowedCategoryIds.length === 0) {
      return [];
    }

    const rows = await prisma.transaction.findMany({
      where: {
        householdId,
        periodYm,
        // Event / Project Budget (RAB) expenses are isolated from regular monthly budgets & averages
        eventBudgetId: null,
        OR: [
          { type: "EXPENSE" },
          { type: "DEBT_PAYMENT", categoryId: { not: null } },
        ],
        ...(visibleMemberIds !== undefined
          ? { memberId: { in: [...visibleMemberIds] } }
          : {}),
        ...(allowedCategoryIds !== undefined
          ? { categoryId: { in: [...allowedCategoryIds] } }
          : {}),
      },
      include: {
        member: {
          select: { name: true },
        },
        category: {
          select: {
            name: true,
            parentId: true,
            isActive: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      transactionId: row.id,
      memberId: row.memberId,
      memberName: row.member.name,
      categoryId: row.categoryId,
      categoryName: row.category?.name ?? null,
      parentCategoryId: row.category?.parentId ?? null,
      categoryIsActive: row.category?.isActive ?? true,
      amount: Money.fromDecimalLike(row.amount),
    }));
  }
}

export const monthlyBudgetRepository = new PrismaMonthlyBudgetRepository();
