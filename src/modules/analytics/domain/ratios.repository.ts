import type { FinancialHealthRatiosDataset } from "./ratios.entity";

export interface LoadRatiosDatasetOptions {
  periodYm: string;
  previousPeriodYm: string;
  visibleMemberIds?: readonly string[];
  allowedCategoryIds?: readonly string[];
}

export interface AnalyticsRatiosRepository {
  loadFinancialHealthRatiosDataset(
    householdId: string,
    options: LoadRatiosDatasetOptions,
  ): Promise<FinancialHealthRatiosDataset | null>;
}
