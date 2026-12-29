import type { SavingsSummaryRepository } from "@/modules/ledger/domain/savings-summary.repository";
import { aggregateSavingsSummary } from "@/modules/ledger/domain/savings-summary.rules";
import {
  toSavingsSummaryDto,
  type SavingsSummaryDto,
  type SavingsSummaryQueryDto,
} from "@/modules/ledger/interface/savings-summary.dto";
import {
  getAllowedCategoryIds,
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";

export class GetSavingsSummaryUseCase {
  constructor(private readonly savingsRepository: SavingsSummaryRepository) {}

  public async execute(
    ctx: TenantContext,
    query: SavingsSummaryQueryDto,
  ): Promise<SavingsSummaryDto> {
    requireMenuAccess(ctx, "budgets");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx) ?? undefined;

    const pockets = await this.savingsRepository.listSavingsPockets(
      ctx.householdId,
      {
        accountId: query.accountId,
        includeArchived: query.includeArchived,
        visibleMemberIds,
      },
    );

    const pocketIds = pockets.map((p) => p.id);

    const [transactions, sinkingFunds] = await Promise.all([
      pocketIds.length > 0
        ? this.savingsRepository.listPocketTransactions(
            ctx.householdId,
            pocketIds,
            visibleMemberIds,
          )
        : Promise.resolve([]),
      this.savingsRepository.listSinkingFundsData(ctx.householdId, {
        includeArchived: query.includeArchived,
        visibleMemberIds,
        allowedCategoryIds,
      }),
    ]);

    const summary = aggregateSavingsSummary({
      householdId: ctx.householdId,
      periodYm: query.periodYm ?? null,
      pockets,
      transactions,
      sinkingFunds,
    });

    return toSavingsSummaryDto(summary);
  }
}
