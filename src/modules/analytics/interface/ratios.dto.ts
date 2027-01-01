import { z } from "zod";
import type {
  FinancialHealthRatiosEntity,
  FinancialRatioItemEntity,
  FinancialRatioKey,
  RatioBenchmarkEntity,
  RatioEdgeCase,
  RatioStatus,
  RatioStatusCounts,
  RatioUnit,
  TopExpenseCategoryEntity,
} from "@/modules/analytics/domain/ratios.entity";
import {
  DEFAULT_EMERGENCY_FUND_TARGET_MONTHS,
  MAX_EMERGENCY_FUND_TARGET_MONTHS,
  MIN_EMERGENCY_FUND_TARGET_MONTHS,
} from "@/modules/analytics/domain/ratios.rules";

export const FinancialRatiosQuerySchema = z.object({
  period: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must match YYYY-MM format")
    .optional(),
  emergencyFundMonths: z.coerce
    .number()
    .int("emergencyFundMonths must be an integer")
    .min(
      MIN_EMERGENCY_FUND_TARGET_MONTHS,
      `emergencyFundMonths must be at least ${MIN_EMERGENCY_FUND_TARGET_MONTHS}`,
    )
    .max(
      MAX_EMERGENCY_FUND_TARGET_MONTHS,
      `emergencyFundMonths must be at most ${MAX_EMERGENCY_FUND_TARGET_MONTHS}`,
    )
    .optional()
    .default(DEFAULT_EMERGENCY_FUND_TARGET_MONTHS),
});

export type FinancialRatiosQueryDto = z.infer<
  typeof FinancialRatiosQuerySchema
>;

export interface TopExpenseCategoryDto {
  categoryId: string | null;
  categoryName: string;
  amount: string;
  sharePercent: number;
}

export interface FinancialRatioItemDto {
  key: FinancialRatioKey;
  unit: RatioUnit;
  value: number | null;
  amount: string | null;
  previousValue: number | null;
  previousAmount: string | null;
  delta: number | null;
  deltaAmount: string | null;
  deltaPercent: number | null;
  isDeltaFavorable: boolean | null;
  status: RatioStatus;
  score: number | null;
  isComputable: boolean;
  edgeCase: RatioEdgeCase;
  benchmark: RatioBenchmarkEntity;
  components: {
    numerator: string;
    denominator: string | null;
    targetAmount: string | null;
    shortfallAmount: string | null;
    monthsCovered?: number | null;
    previousMonthsCovered?: number | null;
    deltaMonthsCovered?: number | null;
    targetMonths?: number;
    minTargetMonths?: number;
    shortfallMonths?: number | null;
    topExpenseCategories?: TopExpenseCategoryDto[];
    cashFlowMarginPercent?: number | null;
    netCashFlowAfterDebt?: string;
  };
}

export interface FinancialHealthRatiosDto {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  periodYm: string;
  previousPeriodYm: string;
  healthScore: number | null;
  maxScore: number;
  previousHealthScore: number | null;
  healthScoreDelta: number | null;
  overallStatus: RatioStatus;
  statusCounts: RatioStatusCounts;
  summary: {
    totalIncome: string;
    totalExpenses: string;
    totalSavings: string;
    totalInvestmentsBuy: string;
    totalSavingsAndInvestments: string;
    totalDebtPayments: string;
    netCashFlow: string;
    netCashFlowAfterDebt: string;
    totalCashAndBank: string;
    totalEmergencyFund: string;
    totalInvestmentValue: string;
    totalDerivedLiquidAssets: string;
    totalPhysicalAssets: string;
    totalAssets: string;
    totalRemainingDebt: string;
    netWorth: string;
    previousPeriod: {
      periodYm: string;
      totalIncome: string;
      totalExpenses: string;
      totalSavings: string;
      totalInvestmentsBuy: string;
      totalSavingsAndInvestments: string;
      totalDebtPayments: string;
      netCashFlow: string;
    };
  };
  ratios: FinancialRatioItemDto[];
  byKey: Record<FinancialRatioKey, FinancialRatioItemDto>;
}

function toTopExpenseCategoryDto(
  entry: TopExpenseCategoryEntity,
): TopExpenseCategoryDto {
  return {
    categoryId: entry.categoryId,
    categoryName: entry.categoryName,
    amount: entry.amount.toDecimalString(),
    sharePercent: entry.sharePercent,
  };
}

function toFinancialRatioItemDto(
  item: FinancialRatioItemEntity,
): FinancialRatioItemDto {
  const components: FinancialRatioItemDto["components"] = {
    numerator: item.components.numerator.toDecimalString(),
    denominator: item.components.denominator
      ? item.components.denominator.toDecimalString()
      : null,
    targetAmount: item.components.targetAmount
      ? item.components.targetAmount.toDecimalString()
      : null,
    shortfallAmount: item.components.shortfallAmount
      ? item.components.shortfallAmount.toDecimalString()
      : null,
  };

  if (item.components.monthsCovered !== undefined) {
    components.monthsCovered = item.components.monthsCovered;
  }
  if (item.components.previousMonthsCovered !== undefined) {
    components.previousMonthsCovered = item.components.previousMonthsCovered;
  }
  if (item.components.deltaMonthsCovered !== undefined) {
    components.deltaMonthsCovered = item.components.deltaMonthsCovered;
  }
  if (item.components.targetMonths !== undefined) {
    components.targetMonths = item.components.targetMonths;
  }
  if (item.components.minTargetMonths !== undefined) {
    components.minTargetMonths = item.components.minTargetMonths;
  }
  if (item.components.shortfallMonths !== undefined) {
    components.shortfallMonths = item.components.shortfallMonths;
  }
  if (item.components.topExpenseCategories !== undefined) {
    components.topExpenseCategories = item.components.topExpenseCategories.map(
      toTopExpenseCategoryDto,
    );
  }
  if (item.components.cashFlowMarginPercent !== undefined) {
    components.cashFlowMarginPercent = item.components.cashFlowMarginPercent;
  }
  if (item.components.netCashFlowAfterDebt !== undefined) {
    components.netCashFlowAfterDebt =
      item.components.netCashFlowAfterDebt.toDecimalString();
  }

  return {
    key: item.key,
    unit: item.unit,
    value: item.value,
    amount: item.amount ? item.amount.toDecimalString() : null,
    previousValue: item.previousValue,
    previousAmount: item.previousAmount
      ? item.previousAmount.toDecimalString()
      : null,
    delta: item.delta,
    deltaAmount: item.deltaAmount ? item.deltaAmount.toDecimalString() : null,
    deltaPercent: item.deltaPercent,
    isDeltaFavorable: item.isDeltaFavorable,
    status: item.status,
    score: item.score,
    isComputable: item.isComputable,
    edgeCase: item.edgeCase,
    benchmark: { ...item.benchmark },
    components,
  };
}

export function toFinancialHealthRatiosDto(
  entity: FinancialHealthRatiosEntity,
): FinancialHealthRatiosDto {
  const byKey = {} as Record<FinancialRatioKey, FinancialRatioItemDto>;
  for (const [key, item] of Object.entries(entity.byKey) as [
    FinancialRatioKey,
    FinancialRatioItemEntity,
  ][]) {
    byKey[key] = toFinancialRatioItemDto(item);
  }

  return {
    householdId: entity.householdId,
    householdName: entity.householdName,
    baseCurrency: entity.baseCurrency,
    periodYm: entity.periodYm,
    previousPeriodYm: entity.previousPeriodYm,
    healthScore: entity.healthScore,
    maxScore: entity.maxScore,
    previousHealthScore: entity.previousHealthScore,
    healthScoreDelta: entity.healthScoreDelta,
    overallStatus: entity.overallStatus,
    statusCounts: { ...entity.statusCounts },
    summary: {
      totalIncome: entity.summary.totalIncome.toDecimalString(),
      totalExpenses: entity.summary.totalExpenses.toDecimalString(),
      totalSavings: entity.summary.totalSavings.toDecimalString(),
      totalInvestmentsBuy: entity.summary.totalInvestmentsBuy.toDecimalString(),
      totalSavingsAndInvestments:
        entity.summary.totalSavingsAndInvestments.toDecimalString(),
      totalDebtPayments: entity.summary.totalDebtPayments.toDecimalString(),
      netCashFlow: entity.summary.netCashFlow.toDecimalString(),
      netCashFlowAfterDebt:
        entity.summary.netCashFlowAfterDebt.toDecimalString(),
      totalCashAndBank: entity.summary.totalCashAndBank.toDecimalString(),
      totalEmergencyFund: entity.summary.totalEmergencyFund.toDecimalString(),
      totalInvestmentValue:
        entity.summary.totalInvestmentValue.toDecimalString(),
      totalDerivedLiquidAssets:
        entity.summary.totalDerivedLiquidAssets.toDecimalString(),
      totalPhysicalAssets: entity.summary.totalPhysicalAssets.toDecimalString(),
      totalAssets: entity.summary.totalAssets.toDecimalString(),
      totalRemainingDebt: entity.summary.totalRemainingDebt.toDecimalString(),
      netWorth: entity.summary.netWorth.toDecimalString(),
      previousPeriod: {
        periodYm: entity.summary.previousPeriod.periodYm,
        totalIncome: entity.summary.previousPeriod.totalIncome.toDecimalString(),
        totalExpenses:
          entity.summary.previousPeriod.totalExpenses.toDecimalString(),
        totalSavings:
          entity.summary.previousPeriod.totalSavings.toDecimalString(),
        totalInvestmentsBuy:
          entity.summary.previousPeriod.totalInvestmentsBuy.toDecimalString(),
        totalSavingsAndInvestments:
          entity.summary.previousPeriod.totalSavingsAndInvestments.toDecimalString(),
        totalDebtPayments:
          entity.summary.previousPeriod.totalDebtPayments.toDecimalString(),
        netCashFlow: entity.summary.previousPeriod.netCashFlow.toDecimalString(),
      },
    },
    ratios: entity.ratios.map((item) => byKey[item.key]),
    byKey,
  };
}
