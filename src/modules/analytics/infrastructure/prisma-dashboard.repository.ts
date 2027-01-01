import type {
  FamilyDashboardDataset,
  RecentTransactionSnapshot,
  TrendTransactionSnapshot,
} from "@/modules/analytics/domain/insights.entity";
import type {
  AnalyticsDashboardRepository,
  LoadDashboardDatasetOptions,
} from "@/modules/analytics/domain/insights.repository";
import type { MonthlyBudgetEntity } from "@/modules/budgeting/domain/monthly-budget.entity";
import { monthlyBudgetRepository } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import type { TransactionType } from "@/modules/ledger/domain/transaction.entity";
import { physicalAssetRepository } from "@/modules/wealth/infrastructure/prisma-physical-asset.repository";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

function resolvePrimaryAccountName(
  type: TransactionType,
  sourceName: string | null,
  destName: string | null,
): string | null {
  if (type === "INCOME" || type === "SAVING" || type === "ADJUSTMENT") {
    return destName ?? sourceName;
  }
  return sourceName ?? destName;
}

/**
 * Resolves the effective monthly budget for read-only analytics without mutating
 * the database: if no row exists for `periodYm`, projects active items from the
 * latest previous month (matching Auto-Carryover rules).
 */
async function resolveEffectiveBudgetReadOnly(
  householdId: string,
  periodYm: string,
  allowedCategoryIds?: readonly string[],
): Promise<MonthlyBudgetEntity | null> {
  let budget = await monthlyBudgetRepository.findByPeriod(
    householdId,
    periodYm,
  );

  if (!budget) {
    const previous = await monthlyBudgetRepository.findLatestBeforePeriod(
      householdId,
      periodYm,
    );
    if (previous) {
      budget = {
        ...previous,
        periodYm,
        sourcePeriodYm: previous.periodYm,
        items: previous.items.filter((item) => item.categoryIsActive),
      };
    }
  }

  if (budget !== null && allowedCategoryIds !== undefined) {
    return {
      ...budget,
      items: budget.items.filter((item) =>
        allowedCategoryIds.includes(item.categoryId),
      ),
    };
  }

  return budget;
}

export class PrismaAnalyticsDashboardRepository
  implements AnalyticsDashboardRepository
{
  public async loadDashboardDataset(
    householdId: string,
    options: LoadDashboardDatasetOptions,
  ): Promise<FamilyDashboardDataset | null> {
    const {
      periodYm,
      previousPeriodYm,
      trendPeriods,
      recentLimit,
      memberId,
      visibleMemberIds,
      allowedCategoryIds,
    } = options;

    const household = await prisma.household.findFirst({
      where: { id: householdId },
      select: {
        id: true,
        name: true,
        baseCurrency: true,
      },
    });

    if (!household) {
      return null;
    }

    const periodSet = Array.from(
      new Set<string>([...trendPeriods, previousPeriodYm, periodYm]),
    );
    const shouldSkipTransactions =
      allowedCategoryIds !== undefined && allowedCategoryIds.length === 0;

    const txScopeFilter = {
      householdId,
      ...(visibleMemberIds !== undefined
        ? { memberId: { in: [...visibleMemberIds] } }
        : {}),
      ...(allowedCategoryIds !== undefined
        ? { categoryId: { in: [...allowedCategoryIds] } }
        : {}),
    };

    const [
      trendTxRows,
      recentTxRows,
      budget,
      budgetExpenses,
      wealthDataset,
      unreadNotificationsCount,
    ] = await Promise.all([
      shouldSkipTransactions
        ? Promise.resolve([])
        : prisma.transaction.findMany({
            where: {
              ...txScopeFilter,
              periodYm: { in: periodSet },
            },
            select: {
              id: true,
              periodYm: true,
              type: true,
              amount: true,
              categoryId: true,
              eventBudgetId: true,
              accountSourceId: true,
              category: {
                select: { name: true, parentId: true },
              },
              investment: {
                select: { action: true },
              },
            },
          }),
      shouldSkipTransactions || recentLimit <= 0
        ? Promise.resolve([])
        : prisma.transaction.findMany({
            where: txScopeFilter,
            orderBy: [{ date: "desc" }, { createdAt: "desc" }],
            take: recentLimit,
            select: {
              id: true,
              date: true,
              periodYm: true,
              type: true,
              amount: true,
              note: true,
              memberId: true,
              categoryId: true,
              accountSourceId: true,
              accountDestId: true,
              member: { select: { name: true } },
              category: { select: { name: true } },
              accountSource: { select: { name: true } },
              accountDest: { select: { name: true } },
            },
          }),
      resolveEffectiveBudgetReadOnly(householdId, periodYm, allowedCategoryIds),
      monthlyBudgetRepository.listExpensesForPeriod(
        householdId,
        periodYm,
        visibleMemberIds,
        allowedCategoryIds,
      ),
      physicalAssetRepository.loadNetWorthDataset(householdId, {
        visibleMemberIds,
      }),
      prisma.notification.count({
        where: {
          householdId,
          memberId,
          isRead: false,
        },
      }),
    ]);

    const trendTransactions: TrendTransactionSnapshot[] = trendTxRows.map(
      (row) => ({
        id: row.id,
        periodYm: row.periodYm,
        type: row.type,
        amount: Money.fromDecimalLike(row.amount),
        categoryId: row.categoryId,
        categoryName: row.category?.name ?? null,
        parentCategoryId: row.category?.parentId ?? null,
        eventBudgetId: row.eventBudgetId,
        accountSourceId: row.accountSourceId,
        investmentAction: row.investment?.action ?? null,
      }),
    );

    const recentTransactions: RecentTransactionSnapshot[] = recentTxRows.map(
      (row) => {
        const accountSourceName = row.accountSource?.name ?? null;
        const accountDestName = row.accountDest?.name ?? null;
        return {
          id: row.id,
          date: row.date,
          periodYm: row.periodYm,
          type: row.type,
          amount: Money.fromDecimalLike(row.amount),
          note: row.note,
          memberId: row.memberId,
          memberName: row.member.name,
          categoryId: row.categoryId,
          categoryName: row.category?.name ?? null,
          accountSourceId: row.accountSourceId,
          accountSourceName,
          accountDestId: row.accountDestId,
          accountDestName,
          accountName: resolvePrimaryAccountName(
            row.type,
            accountSourceName,
            accountDestName,
          ),
        };
      },
    );

    return {
      household,
      periodYm,
      previousPeriodYm,
      trendPeriods: [...trendPeriods],
      trendTransactions,
      budget,
      budgetExpenses,
      wealthDataset,
      recentTransactions,
      unreadNotificationsCount,
    };
  }
}

export const analyticsDashboardRepository =
  new PrismaAnalyticsDashboardRepository();
