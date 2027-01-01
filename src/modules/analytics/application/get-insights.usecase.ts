import type { AnalyticsDashboardRepository } from "@/modules/analytics/domain/insights.repository";
import { computeInsightsReport } from "@/modules/analytics/domain/insights.rules";
import {
  assertValidPeriodYm,
  getCurrentPeriodYm,
  getPreviousPeriodYm,
} from "@/modules/analytics/domain/ratios.rules";
import {
  toInsightsReportDto,
  type AnalyticsInsightsQueryDto,
  type InsightsReportDto,
} from "@/modules/analytics/interface/dashboard.dto";
import {
  getAllowedCategoryIds,
  getVisibleMemberIds,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, NotFoundError } from "@/shared/domain/errors";

function requireDashboardOrAnalyticsAccess(ctx: TenantContext): void {
  if (ctx.role === "OWNER") {
    return;
  }
  if (
    !ctx.allowedMenus.includes("analytics") &&
    !ctx.allowedMenus.includes("dashboard")
  ) {
    throw new ForbiddenError(
      'Access to menu "analytics" or "dashboard" is not permitted',
      "MENU_ACCESS_DENIED",
    );
  }
}

export class GetAnalyticsInsightsUseCase {
  constructor(private readonly repository: AnalyticsDashboardRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: Partial<AnalyticsInsightsQueryDto>,
  ): Promise<InsightsReportDto> {
    requireDashboardOrAnalyticsAccess(ctx);

    const periodYm = query?.period ?? getCurrentPeriodYm();
    assertValidPeriodYm(periodYm);
    const previousPeriodYm = getPreviousPeriodYm(periodYm);

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx) ?? undefined;

    const dataset = await this.repository.loadDashboardDataset(
      ctx.householdId,
      {
        periodYm,
        previousPeriodYm,
        trendPeriods: [previousPeriodYm, periodYm],
        recentLimit: 0,
        memberId: ctx.memberId,
        visibleMemberIds,
        allowedCategoryIds,
      },
    );

    if (!dataset) {
      throw new NotFoundError("Household not found", "HOUSEHOLD_NOT_FOUND");
    }

    const report = computeInsightsReport(dataset, {
      emergencyFundTargetMonths: query?.emergencyFundMonths,
    });

    return toInsightsReportDto(report);
  }
}
