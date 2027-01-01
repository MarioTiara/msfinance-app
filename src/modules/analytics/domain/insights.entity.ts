import type {
  BudgetExpenseEntry,
  BudgetStatus,
  MonthlyBudgetEntity,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import type { TransactionType } from "@/modules/ledger/domain/transaction.entity";
import type { NetWorthDataset } from "@/modules/wealth/domain/physical-asset.repository";
import type { Money } from "@/shared/domain/money";
import type {
  AnalyticsHouseholdSnapshot,
  FinancialRatioKey,
  RatioStatus,
  RatioStatusCounts,
  RatioTransactionSnapshot,
  RatioUnit,
} from "./ratios.entity";

export type InsightSeverity = "CRITICAL" | "WARNING" | "INFO";

export type InsightCategory = "BUDGET" | "FINANCIAL_HEALTH";

export type InsightCode =
  | "CATEGORY_OVER_BUDGET"
  | "CATEGORY_BUDGET_WARNING"
  | "UNBUDGETED_EXPENSE"
  | "SAVINGS_RATIO_LOW"
  | "DSR_HIGH"
  | "EXPENSE_RATIO_HIGH"
  | "CASH_FLOW_DEFICIT"
  | "EMERGENCY_FUND_LOW"
  | "LIQUIDITY_RATIO_LOW"
  | "INVESTMENT_RATIO_LOW"
  | "FINANCIAL_HEALTH_ON_TRACK";

export type InsightActionEntityType =
  | "BUDGET"
  | "RATIOS"
  | "DEBT"
  | "WEALTH"
  | "TRANSACTIONS";

export interface InsightActionTarget {
  route: string;
  entityType: InsightActionEntityType;
  entityId: string | null;
}

export interface InsightMetadata {
  categoryId?: string | null;
  categoryName?: string;
  plannedAmount?: Money;
  actualAmount?: Money;
  remainingAmount?: Money;
  overBudgetAmount?: Money;
  utilizationPercent?: number;
  overBudgetPercent?: number;
  ratioKey?: FinancialRatioKey;
  unit?: RatioUnit;
  currentValue?: number | null;
  targetValue?: number;
  amount?: Money | null;
  shortfallAmount?: Money | null;
  monthsCovered?: number | null;
  targetMonths?: number;
  healthScore?: number | null;
}

export interface AnalyticsInsightEntity {
  id: string;
  code: InsightCode;
  category: InsightCategory;
  severity: InsightSeverity;
  priorityScore: number;
  actionTarget: InsightActionTarget;
  metadata: InsightMetadata;
}

export interface InsightsCounts {
  critical: number;
  warning: number;
  info: number;
  total: number;
}

export interface InsightsReportEntity {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  periodYm: string;
  counts: InsightsCounts;
  insights: AnalyticsInsightEntity[];
}

export interface RecentTransactionSnapshot {
  id: string;
  date: Date;
  periodYm: string;
  type: TransactionType;
  amount: Money;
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

export interface TrendTransactionSnapshot extends RatioTransactionSnapshot {
  parentCategoryId: string | null;
}

export interface FamilyDashboardDataset {
  household: AnalyticsHouseholdSnapshot;
  periodYm: string;
  previousPeriodYm: string;
  trendPeriods: string[];
  trendTransactions: TrendTransactionSnapshot[];
  budget: MonthlyBudgetEntity | null;
  budgetExpenses: BudgetExpenseEntry[];
  wealthDataset: NetWorthDataset;
  recentTransactions: RecentTransactionSnapshot[];
  unreadNotificationsCount: number;
}

export interface NetWorthSummaryCardEntity {
  totalNetWorth: Money;
  totalAssets: Money;
  totalRemainingDebt: Money;
  monthOverMonthChangeAmount: Money;
  monthOverMonthChangePercent: number | null;
  changeBasis: "FLOW_ESTIMATED";
  liquidAssets: {
    amount: Money;
    sharePercent: number;
    cashAndBankAmount: Money;
    investmentsAmount: Money;
  };
  physicalAssets: {
    amount: Money;
    sharePercent: number;
  };
}

export interface MonthlyCashFlowStripEntity {
  periodYm: string;
  totalIncome: Money;
  totalExpenses: Money;
  remainingSpendableBalance: Money;
  totalDebtPayments: Money;
  totalSavingsAndInvestments: Money;
  remainingAfterDebt: Money;
}

export interface CompactRatioSummaryEntity {
  key: FinancialRatioKey;
  unit: RatioUnit;
  value: number | null;
  amount: Money | null;
  monthsCovered: number | null;
  status: RatioStatus;
  isComputable: boolean;
}

export interface BudgetVsActualItemEntity {
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  plannedAmount: Money;
  actualAmount: Money;
  remainingBalance: Money;
  utilizationPercent: number | null;
  status: BudgetStatus;
  isUnbudgeted: boolean;
}

export interface BudgetVsActualChartEntity {
  periodYm: string;
  totalPlanned: Money;
  totalActual: Money;
  remainingBalance: Money;
  utilizationPercent: number | null;
  status: BudgetStatus;
  items: BudgetVsActualItemEntity[];
}

export interface IncomeVsExpensePointEntity {
  periodYm: string;
  totalIncome: Money;
  totalExpenses: Money;
  totalDebtPayments: Money;
  totalSavingsAndInvestments: Money;
  netCashFlow: Money;
}

export interface ExpenseDistributionItemEntity {
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  amount: Money;
  sharePercent: number;
  transactionCount: number;
}

export interface ExpenseDistributionChartEntity {
  periodYm: string;
  totalExpenses: Money;
  items: ExpenseDistributionItemEntity[];
}

export interface FamilyDashboardEntity {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  periodYm: string;
  previousPeriodYm: string;
  unreadNotificationsCount: number;
  netWorth: NetWorthSummaryCardEntity;
  cashFlow: MonthlyCashFlowStripEntity;
  ratiosSummary: {
    healthScore: number | null;
    maxScore: number;
    healthScoreDelta: number | null;
    overallStatus: RatioStatus;
    statusCounts: RatioStatusCounts;
    items: CompactRatioSummaryEntity[];
  };
  topInsights: AnalyticsInsightEntity[];
  insightsCounts: InsightsCounts;
  recentTransactions: RecentTransactionSnapshot[];
  charts: {
    budgetVsActual: BudgetVsActualChartEntity;
    incomeVsExpenseTrend: IncomeVsExpensePointEntity[];
    expenseDistributionByCategory: ExpenseDistributionChartEntity;
  };
}
