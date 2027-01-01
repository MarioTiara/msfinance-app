import type {
  FinancialHealthRatiosDataset,
  RatioTransactionSnapshot,
} from "@/modules/analytics/domain/ratios.entity";
import type {
  AnalyticsRatiosRepository,
  LoadRatiosDatasetOptions,
} from "@/modules/analytics/domain/ratios.repository";
import { physicalAssetRepository } from "@/modules/wealth/infrastructure/prisma-physical-asset.repository";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

export class PrismaAnalyticsRatiosRepository
  implements AnalyticsRatiosRepository
{
  public async loadFinancialHealthRatiosDataset(
    householdId: string,
    options: LoadRatiosDatasetOptions,
  ): Promise<FinancialHealthRatiosDataset | null> {
    const { periodYm, previousPeriodYm, visibleMemberIds, allowedCategoryIds } =
      options;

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

    const shouldSkipTransactions =
      allowedCategoryIds !== undefined && allowedCategoryIds.length === 0;

    const [transactionRows, wealthDataset] = await Promise.all([
      shouldSkipTransactions
        ? Promise.resolve([])
        : prisma.transaction.findMany({
            where: {
              householdId,
              periodYm: { in: [periodYm, previousPeriodYm] },
              ...(visibleMemberIds !== undefined
                ? { memberId: { in: [...visibleMemberIds] } }
                : {}),
              ...(allowedCategoryIds !== undefined
                ? { categoryId: { in: [...allowedCategoryIds] } }
                : {}),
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
                select: { name: true },
              },
              investment: {
                select: { action: true },
              },
            },
          }),
      physicalAssetRepository.loadNetWorthDataset(householdId, {
        visibleMemberIds,
      }),
    ]);

    const currentTransactions: RatioTransactionSnapshot[] = [];
    const previousTransactions: RatioTransactionSnapshot[] = [];

    for (const row of transactionRows) {
      const snapshot: RatioTransactionSnapshot = {
        id: row.id,
        periodYm: row.periodYm,
        type: row.type,
        amount: Money.fromDecimalLike(row.amount),
        categoryId: row.categoryId,
        categoryName: row.category?.name ?? null,
        eventBudgetId: row.eventBudgetId,
        accountSourceId: row.accountSourceId,
        investmentAction: row.investment?.action ?? null,
      };

      if (row.periodYm === periodYm) {
        currentTransactions.push(snapshot);
      } else if (row.periodYm === previousPeriodYm) {
        previousTransactions.push(snapshot);
      }
    }

    return {
      household,
      periodYm,
      previousPeriodYm,
      currentTransactions,
      previousTransactions,
      wealthDataset,
    };
  }
}

export const analyticsRatiosRepository = new PrismaAnalyticsRatiosRepository();
