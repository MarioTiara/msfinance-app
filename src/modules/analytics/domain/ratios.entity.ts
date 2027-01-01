import type { TransactionType } from "@/modules/ledger/domain/transaction.entity";
import type { InvestmentAction } from "@/modules/wealth/domain/investment.entity";
import type { NetWorthDataset } from "@/modules/wealth/domain/physical-asset.repository";
import type { Money } from "@/shared/domain/money";

export const FINANCIAL_RATIO_KEYS = [
  "savings_ratio",
  "debt_service_ratio",
  "expense_ratio",
  "emergency_fund_ratio",
  "investment_ratio",
  "cash_flow_ratio",
  "liquidity_ratio",
] as const;

export type FinancialRatioKey = (typeof FINANCIAL_RATIO_KEYS)[number];

export type RatioStatus = "HEALTHY" | "WARNING" | "CRITICAL" | "NO_DATA";

export type RatioUnit = "PERCENT" | "MULTIPLIER" | "CURRENCY";

export type RatioBenchmarkOperator = "GT" | "GTE" | "LT" | "LTE" | "POSITIVE";

export type RatioEdgeCase =
  | "ZERO_INCOME"
  | "ZERO_INCOME_WITH_OUTFLOW"
  | "ZERO_EXPENSE_WITH_RESERVE"
  | "ZERO_EXPENSE_AND_ZERO_RESERVE"
  | "ZERO_ASSETS"
  | "NO_ACTIVITY"
  | null;

export interface RatioTransactionSnapshot {
  id: string;
  periodYm: string;
  type: TransactionType;
  amount: Money;
  categoryId: string | null;
  categoryName: string | null;
  eventBudgetId: string | null;
  accountSourceId: string | null;
  investmentAction: InvestmentAction | null;
}

export interface AnalyticsHouseholdSnapshot {
  id: string;
  name: string;
  baseCurrency: string;
}

export interface FinancialHealthRatiosDataset {
  household: AnalyticsHouseholdSnapshot;
  periodYm: string;
  previousPeriodYm: string;
  currentTransactions: RatioTransactionSnapshot[];
  previousTransactions: RatioTransactionSnapshot[];
  wealthDataset: NetWorthDataset;
}

export interface MonthlyFlowAggregates {
  periodYm: string;
  transactionCount: number;
  totalIncome: Money;
  totalExpenses: Money;
  totalSavings: Money;
  totalInvestmentsBuy: Money;
  totalSavingsAndInvestments: Money;
  totalDebtPayments: Money;
  netCashFlow: Money;
  netCashFlowAfterDebt: Money;
  topExpenseCategories: TopExpenseCategoryEntity[];
}

export interface TopExpenseCategoryEntity {
  categoryId: string | null;
  categoryName: string;
  amount: Money;
  sharePercent: number;
}

export interface RatioBenchmarkEntity {
  operator: RatioBenchmarkOperator;
  targetValue: number;
  minTargetValue: number | null;
  maxTargetValue: number | null;
  warningThreshold: number | null;
  unit: RatioUnit;
}

export interface FinancialRatioItemEntity {
  key: FinancialRatioKey;
  unit: RatioUnit;
  value: number | null;
  amount: Money | null;
  previousValue: number | null;
  previousAmount: Money | null;
  delta: number | null;
  deltaAmount: Money | null;
  deltaPercent: number | null;
  isDeltaFavorable: boolean | null;
  status: RatioStatus;
  score: number | null;
  isComputable: boolean;
  edgeCase: RatioEdgeCase;
  benchmark: RatioBenchmarkEntity;
  components: {
    numerator: Money;
    denominator: Money | null;
    targetAmount: Money | null;
    shortfallAmount: Money | null;
    monthsCovered?: number | null;
    previousMonthsCovered?: number | null;
    deltaMonthsCovered?: number | null;
    targetMonths?: number;
    minTargetMonths?: number;
    shortfallMonths?: number | null;
    topExpenseCategories?: TopExpenseCategoryEntity[];
    cashFlowMarginPercent?: number | null;
    netCashFlowAfterDebt?: Money;
  };
}

export interface RatioStatusCounts {
  critical: number;
  warning: number;
  healthy: number;
  noData: number;
}

export interface FinancialHealthRatiosEntity {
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
    totalIncome: Money;
    totalExpenses: Money;
    totalSavings: Money;
    totalInvestmentsBuy: Money;
    totalSavingsAndInvestments: Money;
    totalDebtPayments: Money;
    netCashFlow: Money;
    netCashFlowAfterDebt: Money;
    totalCashAndBank: Money;
    totalEmergencyFund: Money;
    totalInvestmentValue: Money;
    totalDerivedLiquidAssets: Money;
    totalPhysicalAssets: Money;
    totalAssets: Money;
    totalRemainingDebt: Money;
    netWorth: Money;
    previousPeriod: {
      periodYm: string;
      totalIncome: Money;
      totalExpenses: Money;
      totalSavings: Money;
      totalInvestmentsBuy: Money;
      totalSavingsAndInvestments: Money;
      totalDebtPayments: Money;
      netCashFlow: Money;
    };
  };
  ratios: FinancialRatioItemEntity[];
  byKey: Record<FinancialRatioKey, FinancialRatioItemEntity>;
}
