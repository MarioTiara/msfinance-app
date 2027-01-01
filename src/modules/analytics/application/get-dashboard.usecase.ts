import type { AnalyticsDashboardRepository } from "@/modules/analytics/domain/insights.repository";
import {
  buildTrendPeriods,
  computeFamilyDashboard,
  DEFAULT_RECENT_TRANSACTIONS_LIMIT,
  DEFAULT_TOP_INSIGHTS_LIMIT,
  DEFAULT_TREND_MONTHS,
} from "@/modules/analytics/domain/insights.rules";
import {
  assertValidPeriodYm,
  getCurrentPeriodYm,
  getPreviousPeriodYm,
} from "@/modules/analytics/domain/ratios.rules";
import {
  toFamilyDashboardDto,
  type FamilyDashboardDto,
  type FamilyDashboardQueryDto,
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
    !ctx.allowedMenus.includes("dashboard") &&
    !ctx.allowedMenus.includes("analytics")
  ) {
    throw new ForbiddenError(
      'Access to menu "dashboard" or "analytics" is not permitted',
      "MENU_ACCESS_DENIED",
    );
  }
}

export class GetFamilyDashboardUseCase {
  constructor(private readonly repository: AnalyticsDashboardRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: Partial<FamilyDashboardQueryDto>,
  ): Promise<FamilyDashboardDto> {
    requireDashboardOrAnalyticsAccess(ctx);

    const periodYm = query?.period ?? getCurrentPeriodYm();
    assertValidPeriodYm(periodYm);
    const previousPeriodYm = getPreviousPeriodYm(periodYm);
    const trendMonths = query?.trendMonths ?? DEFAULT_TREND_MONTHS;
    const trendPeriods = buildTrendPeriods(periodYm, trendMonths);
    const recentLimit = query?.recentLimit ?? DEFAULT_RECENT_TRANSACTIONS_LIMIT;

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx) ?? undefined;

    const dataset = await this.repository.loadDashboardDataset(
      ctx.householdId,
      {
        periodYm,
        previousPeriodYm,
        trendPeriods,
        recentLimit,
        memberId: ctx.memberId,
        visibleMemberIds,
        allowedCategoryIds,
      },
    );

    if (!dataset) {
      throw new NotFoundError("Household not found", "HOUSEHOLD_NOT_FOUND");
    }

    const dashboard = computeFamilyDashboard(dataset, {
      emergencyFundTargetMonths: query?.emergencyFundMonths,
      topInsightsLimit: query?.topInsightsLimit ?? DEFAULT_TOP_INSIGHTS_LIMIT,
    });

    return toFamilyDashboardDto(dashboard);
  }
}
