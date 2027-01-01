import type { FamilyDashboardDataset } from "./insights.entity";

export interface LoadDashboardDatasetOptions {
  periodYm: string;
  previousPeriodYm: string;
  trendPeriods: readonly string[];
  recentLimit: number;
  memberId: string;
  visibleMemberIds?: readonly string[];
  allowedCategoryIds?: readonly string[];
}

export interface AnalyticsDashboardRepository {
  loadDashboardDataset(
    householdId: string,
    options: LoadDashboardDatasetOptions,
  ): Promise<FamilyDashboardDataset | null>;
}
