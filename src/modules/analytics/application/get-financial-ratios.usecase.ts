import type { AnalyticsRatiosRepository } from "@/modules/analytics/domain/ratios.repository";
import {
  assertValidPeriodYm,
  computeFinancialHealthRatios,
  getCurrentPeriodYm,
  getPreviousPeriodYm,
} from "@/modules/analytics/domain/ratios.rules";
import {
  toFinancialHealthRatiosDto,
  type FinancialHealthRatiosDto,
  type FinancialRatiosQueryDto,
} from "@/modules/analytics/interface/ratios.dto";
import {
  getAllowedCategoryIds,
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError } from "@/shared/domain/errors";

export class GetFinancialHealthRatiosUseCase {
  constructor(private readonly repository: AnalyticsRatiosRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: Partial<FinancialRatiosQueryDto>,
  ): Promise<FinancialHealthRatiosDto> {
    requireMenuAccess(ctx, "analytics");

    const periodYm = query?.period ?? getCurrentPeriodYm();
    assertValidPeriodYm(periodYm);
    const previousPeriodYm = getPreviousPeriodYm(periodYm);

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx) ?? undefined;

    const dataset = await this.repository.loadFinancialHealthRatiosDataset(
      ctx.householdId,
      {
        periodYm,
        previousPeriodYm,
        visibleMemberIds,
        allowedCategoryIds,
      },
    );

    if (!dataset) {
      throw new NotFoundError("Household not found", "HOUSEHOLD_NOT_FOUND");
    }

    const entity = computeFinancialHealthRatios(dataset, {
      emergencyFundTargetMonths: query?.emergencyFundMonths,
    });

    return toFinancialHealthRatiosDto(entity);
  }
}
