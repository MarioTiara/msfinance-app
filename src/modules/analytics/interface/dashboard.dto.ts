import { z } from "zod";
import type {
  AnalyticsInsightEntity,
  BudgetVsActualChartEntity,
  BudgetVsActualItemEntity,
  CompactRatioSummaryEntity,
  ExpenseDistributionChartEntity,
  ExpenseDistributionItemEntity,
  FamilyDashboardEntity,
  IncomeVsExpensePointEntity,
  InsightActionTarget,
  InsightCategory,
  InsightCode,
  InsightSeverity,
  InsightsCounts,
  InsightsReportEntity,
  RecentTransactionSnapshot,
} from "@/modules/analytics/domain/insights.entity";
import {
  DEFAULT_RECENT_TRANSACTIONS_LIMIT,
  DEFAULT_TOP_INSIGHTS_LIMIT,
  DEFAULT_TREND_MONTHS,
  MAX_TREND_MONTHS,
  MIN_TREND_MONTHS,
} from "@/modules/analytics/domain/insights.rules";
import type {
  FinancialRatioKey,
  RatioStatus,
  RatioStatusCounts,
  RatioUnit,
} from "@/modules/analytics/domain/ratios.entity";
import {
  DEFAULT_EMERGENCY_FUND_TARGET_MONTHS,
  MAX_EMERGENCY_FUND_TARGET_MONTHS,
  MIN_EMERGENCY_FUND_TARGET_MONTHS,
} from "@/modules/analytics/domain/ratios.rules";
import type { BudgetStatus } from "@/modules/budgeting/domain/monthly-budget.entity";
import type { TransactionType } from "@/modules/ledger/domain/transaction.entity";

const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const AnalyticsInsightsQuerySchema = z.object({
  period: z
    .string()
    .regex(PERIOD_REGEX, "period must match YYYY-MM format")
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

export type AnalyticsInsightsQueryDto = z.infer<
  typeof AnalyticsInsightsQuerySchema
>;

export const FamilyDashboardQuerySchema = z.object({
  period: z
    .string()
    .regex(PERIOD_REGEX, "period must match YYYY-MM format")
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
  trendMonths: z.coerce
    .number()
    .int("trendMonths must be an integer")
    .min(MIN_TREND_MONTHS, `trendMonths must be at least ${MIN_TREND_MONTHS}`)
    .max(MAX_TREND_MONTHS, `trendMonths must be at most ${MAX_TREND_MONTHS}`)
    .optional()
    .default(DEFAULT_TREND_MONTHS),
  recentLimit: z.coerce
    .number()
    .int("recentLimit must be an integer")
    .min(1, "recentLimit must be at least 1")
    .max(20, "recentLimit must be at most 20")
    .optional()
    .default(DEFAULT_RECENT_TRANSACTIONS_LIMIT),
  topInsightsLimit: z.coerce
    .number()
    .int("topInsightsLimit must be an integer")
    .min(1, "topInsightsLimit must be at least 1")
    .max(10, "topInsightsLimit must be at most 10")
    .optional()
    .default(DEFAULT_TOP_INSIGHTS_LIMIT),
});

export type FamilyDashboardQueryDto = z.infer<
  typeof FamilyDashboardQuerySchema
>;

export interface InsightMetadataDto {
  categoryId?: string | null;
  categoryName?: string;
  plannedAmount?: string;
  actualAmount?: string;
  remainingAmount?: string;
  overBudgetAmount?: string;
  utilizationPercent?: number;
  overBudgetPercent?: number;
  ratioKey?: FinancialRatioKey;
  unit?: RatioUnit;
  currentValue?: number | null;
  targetValue?: number;
  amount?: string | null;
  shortfallAmount?: string | null;
  monthsCovered?: number | null;
  targetMonths?: number;
  healthScore?: number | null;
}

export interface AnalyticsInsightDto {
  id: string;
  code: InsightCode;
  category: InsightCategory;
  severity: InsightSeverity;
  priorityScore: number;
  actionTarget: InsightActionTarget;
  metadata: InsightMetadataDto;
}

export interface InsightsReportDto {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  periodYm: string;
  counts: InsightsCounts;
  insights: AnalyticsInsightDto[];
}

export interface RecentTransactionDto {
  id: string;
  date: string;
  periodYm: string;
  type: TransactionType;
  amount: string;
  note: string | null;
  memberId: string;
  memberName: string;
  categoryId: string | null;
  categoryName: string | null;
  accountSourceId: string | null;
  accountSourceName: string | null;
  accountDestId: string | null;
  accountDestName: string | null;
  accountName: string | null;
}

export interface CompactRatioSummaryDto {
  key: FinancialRatioKey;
  unit: RatioUnit;
  value: number | null;
  amount: string | null;
  monthsCovered: number | null;
  status: RatioStatus;
  isComputable: boolean;
}

export interface BudgetVsActualItemDto {
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  plannedAmount: string;
  actualAmount: string;
  remainingBalance: string;
  utilizationPercent: number | null;
  status: BudgetStatus;
  isUnbudgeted: boolean;
}

export interface BudgetVsActualChartDto {
  periodYm: string;
  totalPlanned: string;
  totalActual: string;
  remainingBalance: string;
  utilizationPercent: number | null;
  status: BudgetStatus;
  items: BudgetVsActualItemDto[];
}

export interface IncomeVsExpensePointDto {
  periodYm: string;
  totalIncome: string;
  totalExpenses: string;
  totalDebtPayments: string;
  totalSavingsAndInvestments: string;
  netCashFlow: string;
}

export interface ExpenseDistributionItemDto {
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  amount: string;
  sharePercent: number;
  transactionCount: number;
}

export interface ExpenseDistributionChartDto {
  periodYm: string;
  totalExpenses: string;
  items: ExpenseDistributionItemDto[];
}

export interface FamilyDashboardDto {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  periodYm: string;
  previousPeriodYm: string;
  unreadNotificationsCount: number;
  netWorth: {
    totalNetWorth: string;
    totalAssets: string;
    totalRemainingDebt: string;
    monthOverMonthChangeAmount: string;
    monthOverMonthChangePercent: number | null;
    changeBasis: "FLOW_ESTIMATED";
    liquidAssets: {
      amount: string;
      sharePercent: number;
      cashAndBankAmount: string;
      investmentsAmount: string;
    };
    physicalAssets: {
      amount: string;
      sharePercent: number;
    };
  };
  cashFlow: {
    periodYm: string;
    totalIncome: string;
    totalExpenses: string;
    remainingSpendableBalance: string;
    totalDebtPayments: string;
    totalSavingsAndInvestments: string;
    remainingAfterDebt: string;
  };
  ratiosSummary: {
    healthScore: number | null;
    maxScore: number;
    healthScoreDelta: number | null;
    overallStatus: RatioStatus;
    statusCounts: RatioStatusCounts;
    items: CompactRatioSummaryDto[];
  };
  topInsights: AnalyticsInsightDto[];
  insightsCounts: InsightsCounts;
  recentTransactions: RecentTransactionDto[];
  charts: {
    budgetVsActual: BudgetVsActualChartDto;
    incomeVsExpenseTrend: IncomeVsExpensePointDto[];
    expenseDistributionByCategory: ExpenseDistributionChartDto;
  };
}

export function toAnalyticsInsightDto(
  insight: AnalyticsInsightEntity,
): AnalyticsInsightDto {
  const m = insight.metadata;
  const metadata: InsightMetadataDto = {};

  if (m.categoryId !== undefined) metadata.categoryId = m.categoryId;
  if (m.categoryName !== undefined) metadata.categoryName = m.categoryName;
  if (m.plannedAmount !== undefined) {
    metadata.plannedAmount = m.plannedAmount.toDecimalString();
  }
  if (m.actualAmount !== undefined) {
    metadata.actualAmount = m.actualAmount.toDecimalString();
  }
  if (m.remainingAmount !== undefined) {
    metadata.remainingAmount = m.remainingAmount.toDecimalString();
  }
  if (m.overBudgetAmount !== undefined) {
    metadata.overBudgetAmount = m.overBudgetAmount.toDecimalString();
  }
  if (m.utilizationPercent !== undefined) {
    metadata.utilizationPercent = m.utilizationPercent;
  }
  if (m.overBudgetPercent !== undefined) {
    metadata.overBudgetPercent = m.overBudgetPercent;
  }
  if (m.ratioKey !== undefined) metadata.ratioKey = m.ratioKey;
  if (m.unit !== undefined) metadata.unit = m.unit;
  if (m.currentValue !== undefined) metadata.currentValue = m.currentValue;
  if (m.targetValue !== undefined) metadata.targetValue = m.targetValue;
  if (m.amount !== undefined) {
    metadata.amount = m.amount ? m.amount.toDecimalString() : null;
  }
  if (m.shortfallAmount !== undefined) {
    metadata.shortfallAmount = m.shortfallAmount
      ? m.shortfallAmount.toDecimalString()
      : null;
  }
  if (m.monthsCovered !== undefined) metadata.monthsCovered = m.monthsCovered;
  if (m.targetMonths !== undefined) metadata.targetMonths = m.targetMonths;
  if (m.healthScore !== undefined) metadata.healthScore = m.healthScore;

  return {
    id: insight.id,
    code: insight.code,
    category: insight.category,
    severity: insight.severity,
    priorityScore: insight.priorityScore,
    actionTarget: { ...insight.actionTarget },
    metadata,
  };
}

export function toInsightsReportDto(
  report: InsightsReportEntity,
): InsightsReportDto {
  return {
    householdId: report.householdId,
    householdName: report.householdName,
    baseCurrency: report.baseCurrency,
    periodYm: report.periodYm,
    counts: { ...report.counts },
    insights: report.insights.map(toAnalyticsInsightDto),
  };
}

function toRecentTransactionDto(
  tx: RecentTransactionSnapshot,
): RecentTransactionDto {
  return {
    id: tx.id,
    date: tx.date.toISOString(),
    periodYm: tx.periodYm,
    type: tx.type,
    amount: tx.amount.toDecimalString(),
    note: tx.note,
    memberId: tx.memberId,
    memberName: tx.memberName,
    categoryId: tx.categoryId,
    categoryName: tx.categoryName,
    accountSourceId: tx.accountSourceId,
    accountSourceName: tx.accountSourceName,
    accountDestId: tx.accountDestId,
    accountDestName: tx.accountDestName,
    accountName: tx.accountName,
  };
}

function toCompactRatioDto(
  item: CompactRatioSummaryEntity,
): CompactRatioSummaryDto {
  return {
    key: item.key,
    unit: item.unit,
    value: item.value,
    amount: item.amount ? item.amount.toDecimalString() : null,
    monthsCovered: item.monthsCovered,
    status: item.status,
    isComputable: item.isComputable,
  };
}

function toBudgetVsActualItemDto(
  item: BudgetVsActualItemEntity,
): BudgetVsActualItemDto {
  return {
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    parentCategoryId: item.parentCategoryId,
    plannedAmount: item.plannedAmount.toDecimalString(),
    actualAmount: item.actualAmount.toDecimalString(),
    remainingBalance: item.remainingBalance.toDecimalString(),
    utilizationPercent: item.utilizationPercent,
    status: item.status,
    isUnbudgeted: item.isUnbudgeted,
  };
}

function toBudgetVsActualChartDto(
  chart: BudgetVsActualChartEntity,
): BudgetVsActualChartDto {
  return {
    periodYm: chart.periodYm,
    totalPlanned: chart.totalPlanned.toDecimalString(),
    totalActual: chart.totalActual.toDecimalString(),
    remainingBalance: chart.remainingBalance.toDecimalString(),
    utilizationPercent: chart.utilizationPercent,
    status: chart.status,
    items: chart.items.map(toBudgetVsActualItemDto),
  };
}

function toIncomeVsExpensePointDto(
  point: IncomeVsExpensePointEntity,
): IncomeVsExpensePointDto {
  return {
    periodYm: point.periodYm,
    totalIncome: point.totalIncome.toDecimalString(),
    totalExpenses: point.totalExpenses.toDecimalString(),
    totalDebtPayments: point.totalDebtPayments.toDecimalString(),
    totalSavingsAndInvestments:
      point.totalSavingsAndInvestments.toDecimalString(),
    netCashFlow: point.netCashFlow.toDecimalString(),
  };
}

function toExpenseDistributionItemDto(
  item: ExpenseDistributionItemEntity,
): ExpenseDistributionItemDto {
  return {
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    parentCategoryId: item.parentCategoryId,
    amount: item.amount.toDecimalString(),
    sharePercent: item.sharePercent,
    transactionCount: item.transactionCount,
  };
}

function toExpenseDistributionChartDto(
  chart: ExpenseDistributionChartEntity,
): ExpenseDistributionChartDto {
  return {
    periodYm: chart.periodYm,
    totalExpenses: chart.totalExpenses.toDecimalString(),
    items: chart.items.map(toExpenseDistributionItemDto),
  };
}

export function toFamilyDashboardDto(
  entity: FamilyDashboardEntity,
): FamilyDashboardDto {
  return {
    householdId: entity.householdId,
    householdName: entity.householdName,
    baseCurrency: entity.baseCurrency,
    periodYm: entity.periodYm,
    previousPeriodYm: entity.previousPeriodYm,
    unreadNotificationsCount: entity.unreadNotificationsCount,
    netWorth: {
      totalNetWorth: entity.netWorth.totalNetWorth.toDecimalString(),
      totalAssets: entity.netWorth.totalAssets.toDecimalString(),
      totalRemainingDebt: entity.netWorth.totalRemainingDebt.toDecimalString(),
      monthOverMonthChangeAmount:
        entity.netWorth.monthOverMonthChangeAmount.toDecimalString(),
      monthOverMonthChangePercent: entity.netWorth.monthOverMonthChangePercent,
      changeBasis: entity.netWorth.changeBasis,
      liquidAssets: {
        amount: entity.netWorth.liquidAssets.amount.toDecimalString(),
        sharePercent: entity.netWorth.liquidAssets.sharePercent,
        cashAndBankAmount:
          entity.netWorth.liquidAssets.cashAndBankAmount.toDecimalString(),
        investmentsAmount:
          entity.netWorth.liquidAssets.investmentsAmount.toDecimalString(),
      },
      physicalAssets: {
        amount: entity.netWorth.physicalAssets.amount.toDecimalString(),
        sharePercent: entity.netWorth.physicalAssets.sharePercent,
      },
    },
    cashFlow: {
      periodYm: entity.cashFlow.periodYm,
      totalIncome: entity.cashFlow.totalIncome.toDecimalString(),
      totalExpenses: entity.cashFlow.totalExpenses.toDecimalString(),
      remainingSpendableBalance:
        entity.cashFlow.remainingSpendableBalance.toDecimalString(),
      totalDebtPayments: entity.cashFlow.totalDebtPayments.toDecimalString(),
      totalSavingsAndInvestments:
        entity.cashFlow.totalSavingsAndInvestments.toDecimalString(),
      remainingAfterDebt: entity.cashFlow.remainingAfterDebt.toDecimalString(),
    },
    ratiosSummary: {
      healthScore: entity.ratiosSummary.healthScore,
      maxScore: entity.ratiosSummary.maxScore,
      healthScoreDelta: entity.ratiosSummary.healthScoreDelta,
      overallStatus: entity.ratiosSummary.overallStatus,
      statusCounts: { ...entity.ratiosSummary.statusCounts },
      items: entity.ratiosSummary.items.map(toCompactRatioDto),
    },
    topInsights: entity.topInsights.map(toAnalyticsInsightDto),
    insightsCounts: { ...entity.insightsCounts },
    recentTransactions: entity.recentTransactions.map(toRecentTransactionDto),
    charts: {
      budgetVsActual: toBudgetVsActualChartDto(entity.charts.budgetVsActual),
      incomeVsExpenseTrend: entity.charts.incomeVsExpenseTrend.map(
        toIncomeVsExpensePointDto,
      ),
      expenseDistributionByCategory: toExpenseDistributionChartDto(
        entity.charts.expenseDistributionByCategory,
      ),
    },
  };
}
