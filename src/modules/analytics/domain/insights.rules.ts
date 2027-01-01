import type { MonthlyBudgetRealizationSummary } from "@/modules/budgeting/domain/monthly-budget.entity";
import { aggregateMonthlyBudgetRealization } from "@/modules/budgeting/domain/monthly-budget.rules";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  AnalyticsInsightEntity,
  BudgetVsActualChartEntity,
  BudgetVsActualItemEntity,
  CompactRatioSummaryEntity,
  ExpenseDistributionChartEntity,
  ExpenseDistributionItemEntity,
  FamilyDashboardDataset,
  FamilyDashboardEntity,
  IncomeVsExpensePointEntity,
  InsightSeverity,
  InsightsCounts,
  InsightsReportEntity,
  NetWorthSummaryCardEntity,
  TrendTransactionSnapshot,
} from "./insights.entity";
import type {
  FinancialHealthRatiosEntity,
  FinancialRatioKey,
} from "./ratios.entity";
import {
  aggregateMonthlyFlows,
  assertValidPeriodYm,
  computeFinancialHealthRatios,
  getPreviousPeriodYm,
} from "./ratios.rules";

export const BUDGET_WARNING_THRESHOLD_PERCENT = 80;
export const BUDGET_OVER_THRESHOLD_PERCENT = 100;
export const DEFAULT_TREND_MONTHS = 6;
export const MIN_TREND_MONTHS = 2;
export const MAX_TREND_MONTHS = 12;
export const DEFAULT_RECENT_TRANSACTIONS_LIMIT = 5;
export const DEFAULT_TOP_INSIGHTS_LIMIT = 3;

const SEVERITY_RANK: Record<InsightSeverity, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

const COMPACT_RATIO_ORDER: readonly FinancialRatioKey[] = [
  "savings_ratio",
  "debt_service_ratio",
  "expense_ratio",
  "emergency_fund_ratio",
  "investment_ratio",
  "cash_flow_ratio",
  "liquidity_ratio",
];

function divideHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new ValidationError("Division by zero is not allowed");
  }

  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;

  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;

  return negative ? -rounded : rounded;
}

function computeExactPercent(numerator: Money, denominator: Money): number | null {
  const denMinor = denominator.toMinorUnits();
  if (denMinor <= 0n) {
    return null;
  }
  const bps = divideHalfAwayFromZero(
    numerator.toMinorUnits() * 10_000n,
    denMinor,
  );
  return Number(bps) / 100;
}

/**
 * Returns a chronological array of `months` period strings (`YYYY-MM`) ending at `endPeriodYm`.
 */
export function buildTrendPeriods(
  endPeriodYm: string,
  months: number = DEFAULT_TREND_MONTHS,
): string[] {
  assertValidPeriodYm(endPeriodYm);
  if (
    !Number.isInteger(months) ||
    months < MIN_TREND_MONTHS ||
    months > MAX_TREND_MONTHS
  ) {
    throw new ValidationError(
      `trendMonths must be an integer between ${MIN_TREND_MONTHS} and ${MAX_TREND_MONTHS}`,
      [
        {
          field: "trendMonths",
          message: `Must be between ${MIN_TREND_MONTHS} and ${MAX_TREND_MONTHS}`,
        },
      ],
      "INVALID_TREND_MONTHS",
    );
  }

  const periods: string[] = [endPeriodYm];
  let cursor = endPeriodYm;
  for (let i = 1; i < months; i += 1) {
    cursor = getPreviousPeriodYm(cursor);
    periods.push(cursor);
  }
  return periods.reverse();
}

export function countInsightsBySeverity(
  insights: readonly AnalyticsInsightEntity[],
): InsightsCounts {
  const counts: InsightsCounts = {
    critical: 0,
    warning: 0,
    info: 0,
    total: insights.length,
  };

  for (const insight of insights) {
    switch (insight.severity) {
      case "CRITICAL":
        counts.critical += 1;
        break;
      case "WARNING":
        counts.warning += 1;
        break;
      case "INFO":
        counts.info += 1;
        break;
    }
  }

  return counts;
}

/**
 * Pure Rule-Based Insight Engine:
 * Evaluates monthly budget threshold alerts (>= 80% warning, > 100% over-budget,
 * unbudgeted expenses) and financial health ratio alerts (Savings Ratio < 20%,
 * DSR >= 30%, Expense Ratio > 50%, Cash Flow deficit, Emergency Fund, Liquidity,
 * and Investment Ratio). Returns raw structured insights prioritized by severity.
 */
export function evaluateInsights(params: {
  periodYm: string;
  ratios: FinancialHealthRatiosEntity;
  budgetRealization: MonthlyBudgetRealizationSummary;
}): AnalyticsInsightEntity[] {
  const { periodYm, ratios, budgetRealization } = params;
  const insights: AnalyticsInsightEntity[] = [];

  // 1. Budget Threshold Alerts (Planned > 0)
  for (const item of budgetRealization.items) {
    if (!item.plannedAmount.isPositive()) {
      if (item.actualAmount.isPositive()) {
        insights.push({
          id: `unbudgeted_expense:${periodYm}:${item.categoryId ?? "uncategorized"}`,
          code: "UNBUDGETED_EXPENSE",
          category: "BUDGET",
          severity: "WARNING",
          priorityScore: 65,
          actionTarget: {
            route: "/budgets",
            entityType: "BUDGET",
            entityId: item.categoryId,
          },
          metadata: {
            categoryId: item.categoryId,
            categoryName: item.categoryName,
            plannedAmount: item.plannedAmount,
            actualAmount: item.actualAmount,
          },
        });
      }
      continue;
    }

    const utilizationPercent =
      computeExactPercent(item.actualAmount, item.plannedAmount) ?? 0;

    if (item.actualAmount.greaterThan(item.plannedAmount)) {
      const overBudgetAmount = item.actualAmount.subtract(item.plannedAmount);
      const overBudgetPercent =
        computeExactPercent(overBudgetAmount, item.plannedAmount) ?? 0;

      insights.push({
        id: `over_budget:${periodYm}:${item.categoryId ?? "uncategorized"}`,
        code: "CATEGORY_OVER_BUDGET",
        category: "BUDGET",
        severity: "CRITICAL",
        priorityScore: 100 + Math.min(overBudgetPercent, 200),
        actionTarget: {
          route: "/budgets",
          entityType: "BUDGET",
          entityId: item.categoryId,
        },
        metadata: {
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          plannedAmount: item.plannedAmount,
          actualAmount: item.actualAmount,
          overBudgetAmount,
          utilizationPercent,
          overBudgetPercent,
        },
      });
    } else if (utilizationPercent >= BUDGET_WARNING_THRESHOLD_PERCENT) {
      insights.push({
        id: `budget_warning:${periodYm}:${item.categoryId ?? "uncategorized"}`,
        code: "CATEGORY_BUDGET_WARNING",
        category: "BUDGET",
        severity: "WARNING",
        priorityScore: 70 + (utilizationPercent - BUDGET_WARNING_THRESHOLD_PERCENT),
        actionTarget: {
          route: "/budgets",
          entityType: "BUDGET",
          entityId: item.categoryId,
        },
        metadata: {
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          plannedAmount: item.plannedAmount,
          actualAmount: item.actualAmount,
          remainingAmount: item.remainingBalance,
          utilizationPercent,
        },
      });
    }
  }

  // 2. Unbudgeted Expenses (logged under categories with no monthly allocation)
  for (const unbudgeted of budgetRealization.unbudgetedExpenses) {
    if (!unbudgeted.actualAmount.isPositive()) {
      continue;
    }
    insights.push({
      id: `unbudgeted_expense:${periodYm}:${unbudgeted.categoryId ?? "uncategorized"}`,
      code: "UNBUDGETED_EXPENSE",
      category: "BUDGET",
      severity: "WARNING",
      priorityScore: 60,
      actionTarget: {
        route: "/budgets",
        entityType: "BUDGET",
        entityId: unbudgeted.categoryId,
      },
      metadata: {
        categoryId: unbudgeted.categoryId,
        categoryName: unbudgeted.categoryName,
        plannedAmount: Money.zero(),
        actualAmount: unbudgeted.actualAmount,
      },
    });
  }

  // 3. Financial Health Ratio Alerts
  const {
    savings_ratio: savings,
    debt_service_ratio: dsr,
    expense_ratio: expense,
    cash_flow_ratio: cashFlow,
    emergency_fund_ratio: emergency,
    liquidity_ratio: liquidity,
    investment_ratio: investment,
  } = ratios.byKey;

  // Cash Flow Deficit / Breakeven
  if (cashFlow.status === "CRITICAL" || cashFlow.status === "WARNING") {
    insights.push({
      id: `cash_flow_deficit:${periodYm}`,
      code: "CASH_FLOW_DEFICIT",
      category: "FINANCIAL_HEALTH",
      severity: cashFlow.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore: cashFlow.status === "CRITICAL" ? 130 : 55,
      actionTarget: {
        route: "/analytics/ratios#cash_flow_ratio",
        entityType: "RATIOS",
        entityId: "cash_flow_ratio",
      },
      metadata: {
        ratioKey: "cash_flow_ratio",
        unit: "CURRENCY",
        currentValue: cashFlow.value,
        targetValue: 0,
        amount: cashFlow.amount,
        shortfallAmount: cashFlow.components.shortfallAmount,
      },
    });
  }

  // Debt Service Ratio (DSR >= 30% or zero-income with debt)
  if (dsr.status === "CRITICAL" || dsr.status === "WARNING") {
    insights.push({
      id: `dsr_high:${periodYm}`,
      code: "DSR_HIGH",
      category: "FINANCIAL_HEALTH",
      severity: dsr.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore:
        dsr.status === "CRITICAL" ? 120 + (dsr.value ?? 50) : 75 + (dsr.value ?? 30),
      actionTarget: {
        route: "/analytics/ratios#debt_service_ratio",
        entityType: "DEBT",
        entityId: "debt_service_ratio",
      },
      metadata: {
        ratioKey: "debt_service_ratio",
        unit: "PERCENT",
        currentValue: dsr.value,
        targetValue: dsr.benchmark.targetValue,
        actualAmount: dsr.components.numerator,
        plannedAmount: dsr.components.targetAmount ?? undefined,
      },
    });
  }

  // Expense Ratio (> 50% or zero-income with expense)
  if (expense.status === "CRITICAL" || expense.status === "WARNING") {
    insights.push({
      id: `expense_ratio_high:${periodYm}`,
      code: "EXPENSE_RATIO_HIGH",
      category: "FINANCIAL_HEALTH",
      severity: expense.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore:
        expense.status === "CRITICAL"
          ? 110 + (expense.value ?? 60)
          : 68 + (expense.value ?? 50),
      actionTarget: {
        route: "/budgets",
        entityType: "BUDGET",
        entityId: null,
      },
      metadata: {
        ratioKey: "expense_ratio",
        unit: "PERCENT",
        currentValue: expense.value,
        targetValue: expense.benchmark.targetValue,
        actualAmount: expense.components.numerator,
        plannedAmount: expense.components.targetAmount ?? undefined,
      },
    });
  }

  // Savings Ratio (<= 20%, i.e., below PRD's > 20% benchmark)
  if (savings.status === "CRITICAL" || savings.status === "WARNING") {
    insights.push({
      id: `savings_ratio_low:${periodYm}`,
      code: "SAVINGS_RATIO_LOW",
      category: "FINANCIAL_HEALTH",
      severity: savings.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore:
        savings.status === "CRITICAL"
          ? 105 + (20 - (savings.value ?? 0))
          : 72 + (20 - (savings.value ?? 0)),
      actionTarget: {
        route: "/analytics/ratios#savings_ratio",
        entityType: "RATIOS",
        entityId: "savings_ratio",
      },
      metadata: {
        ratioKey: "savings_ratio",
        unit: "PERCENT",
        currentValue: savings.value,
        targetValue: savings.benchmark.targetValue,
        actualAmount: savings.components.numerator,
        shortfallAmount: savings.components.shortfallAmount,
      },
    });
  }

  // Emergency Fund Ratio (< targetMonths)
  if (emergency.status === "CRITICAL" || emergency.status === "WARNING") {
    insights.push({
      id: `emergency_fund_low:${periodYm}`,
      code: "EMERGENCY_FUND_LOW",
      category: "FINANCIAL_HEALTH",
      severity: emergency.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore: emergency.status === "CRITICAL" ? 102 : 64,
      actionTarget: {
        route: "/analytics/ratios#emergency_fund_ratio",
        entityType: "RATIOS",
        entityId: "emergency_fund_ratio",
      },
      metadata: {
        ratioKey: "emergency_fund_ratio",
        unit: "MULTIPLIER",
        currentValue: emergency.value,
        targetValue: emergency.benchmark.targetValue,
        monthsCovered: emergency.components.monthsCovered ?? null,
        targetMonths: emergency.components.targetMonths,
        shortfallAmount: emergency.components.shortfallAmount,
      },
    });
  }

  // Liquidity Ratio (< 6x)
  if (liquidity.status === "CRITICAL" || liquidity.status === "WARNING") {
    insights.push({
      id: `liquidity_ratio_low:${periodYm}`,
      code: "LIQUIDITY_RATIO_LOW",
      category: "FINANCIAL_HEALTH",
      severity: liquidity.status === "CRITICAL" ? "CRITICAL" : "WARNING",
      priorityScore: liquidity.status === "CRITICAL" ? 95 : 58,
      actionTarget: {
        route: "/analytics/ratios#liquidity_ratio",
        entityType: "RATIOS",
        entityId: "liquidity_ratio",
      },
      metadata: {
        ratioKey: "liquidity_ratio",
        unit: "MULTIPLIER",
        currentValue: liquidity.value,
        targetValue: liquidity.benchmark.targetValue,
        shortfallAmount: liquidity.components.shortfallAmount,
      },
    });
  }

  // Investment Ratio (< 20% of total assets)
  if (investment.status === "CRITICAL" || investment.status === "WARNING") {
    insights.push({
      id: `investment_ratio_low:${periodYm}`,
      code: "INVESTMENT_RATIO_LOW",
      category: "FINANCIAL_HEALTH",
      severity: investment.status === "CRITICAL" ? "WARNING" : "INFO",
      priorityScore: investment.status === "CRITICAL" ? 52 : 30,
      actionTarget: {
        route: "/wealth",
        entityType: "WEALTH",
        entityId: "investment_ratio",
      },
      metadata: {
        ratioKey: "investment_ratio",
        unit: "PERCENT",
        currentValue: investment.value,
        targetValue: investment.benchmark.targetValue,
        shortfallAmount: investment.components.shortfallAmount,
      },
    });
  }

  // Positive INFO insight when household has activity and zero WARNING/CRITICAL alerts
  const hasAnyWarningOrCritical = insights.some(
    (item) => item.severity === "CRITICAL" || item.severity === "WARNING",
  );
  const hasAnyEvaluatedData = ratios.healthScore !== null;
  if (hasAnyEvaluatedData && !hasAnyWarningOrCritical && insights.length === 0) {
    insights.push({
      id: `financial_health_on_track:${periodYm}`,
      code: "FINANCIAL_HEALTH_ON_TRACK",
      category: "FINANCIAL_HEALTH",
      severity: "INFO",
      priorityScore: 10,
      actionTarget: {
        route: "/analytics/ratios",
        entityType: "RATIOS",
        entityId: null,
      },
      metadata: {
        healthScore: ratios.healthScore,
      },
    });
  }

  return insights.sort((a, b) => {
    const severityDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (severityDiff !== 0) {
      return severityDiff;
    }
    if (b.priorityScore !== a.priorityScore) {
      return b.priorityScore - a.priorityScore;
    }
    return a.id.localeCompare(b.id);
  });
}

function computeBudgetVsActualChart(
  budgetRealization: MonthlyBudgetRealizationSummary,
): BudgetVsActualChartEntity {
  const items: BudgetVsActualItemEntity[] = [];

  for (const item of budgetRealization.items) {
    items.push({
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      parentCategoryId: item.parentCategoryId,
      plannedAmount: item.plannedAmount,
      actualAmount: item.actualAmount,
      remainingBalance: item.remainingBalance,
      utilizationPercent: computeExactPercent(
        item.actualAmount,
        item.plannedAmount,
      ),
      status: item.status,
      isUnbudgeted: false,
    });
  }

  for (const unbudgeted of budgetRealization.unbudgetedExpenses) {
    items.push({
      categoryId: unbudgeted.categoryId,
      categoryName: unbudgeted.categoryName,
      parentCategoryId: unbudgeted.parentCategoryId,
      plannedAmount: unbudgeted.plannedAmount,
      actualAmount: unbudgeted.actualAmount,
      remainingBalance: unbudgeted.remainingBalance,
      utilizationPercent: null,
      status: unbudgeted.status,
      isUnbudgeted: true,
    });
  }

  return {
    periodYm: budgetRealization.periodYm,
    totalPlanned: budgetRealization.totals.totalPlanned,
    totalActual: budgetRealization.totals.totalActual,
    remainingBalance: budgetRealization.totals.remainingBalance,
    utilizationPercent: computeExactPercent(
      budgetRealization.totals.totalActual,
      budgetRealization.totals.totalPlanned,
    ),
    status: budgetRealization.totals.status,
    items,
  };
}

function computeIncomeVsExpenseTrend(
  trendPeriods: readonly string[],
  trendTransactions: readonly TrendTransactionSnapshot[],
): IncomeVsExpensePointEntity[] {
  const byPeriod = new Map<string, TrendTransactionSnapshot[]>();
  for (const period of trendPeriods) {
    byPeriod.set(period, []);
  }
  for (const tx of trendTransactions) {
    const bucket = byPeriod.get(tx.periodYm);
    if (bucket) {
      bucket.push(tx);
    }
  }

  return trendPeriods.map((periodYm) => {
    const flow = aggregateMonthlyFlows(periodYm, byPeriod.get(periodYm) ?? []);
    return {
      periodYm,
      totalIncome: flow.totalIncome,
      totalExpenses: flow.totalExpenses,
      totalDebtPayments: flow.totalDebtPayments,
      totalSavingsAndInvestments: flow.totalSavingsAndInvestments,
      netCashFlow: flow.netCashFlow,
    };
  });
}

function computeExpenseDistributionByCategory(
  periodYm: string,
  currentTransactions: readonly TrendTransactionSnapshot[],
): ExpenseDistributionChartEntity {
  const byCategory = new Map<
    string,
    {
      categoryId: string | null;
      categoryName: string;
      parentCategoryId: string | null;
      amount: Money;
      transactionCount: number;
    }
  >();

  let totalExpenses = Money.zero();

  for (const tx of currentTransactions) {
    // Isolate Event / Project Budget (RAB) expenses from regular monthly distribution
    if (tx.type !== "EXPENSE" || tx.eventBudgetId !== null) {
      continue;
    }

    totalExpenses = totalExpenses.add(tx.amount);
    const key = tx.categoryId ?? "__UNCATEGORIZED__";
    const existing = byCategory.get(key);
    if (existing) {
      existing.amount = existing.amount.add(tx.amount);
      existing.transactionCount += 1;
    } else {
      byCategory.set(key, {
        categoryId: tx.categoryId,
        categoryName: tx.categoryName ?? "Uncategorized",
        parentCategoryId: tx.parentCategoryId,
        amount: tx.amount,
        transactionCount: 1,
      });
    }
  }

  const items: ExpenseDistributionItemEntity[] = Array.from(byCategory.values())
    .sort((a, b) => {
      if (b.amount.greaterThan(a.amount)) return 1;
      if (a.amount.greaterThan(b.amount)) return -1;
      return a.categoryName.localeCompare(b.categoryName);
    })
    .map((entry) => ({
      categoryId: entry.categoryId,
      categoryName: entry.categoryName,
      parentCategoryId: entry.parentCategoryId,
      amount: entry.amount,
      sharePercent: computeExactPercent(entry.amount, totalExpenses) ?? 0,
      transactionCount: entry.transactionCount,
    }));

  return {
    periodYm,
    totalExpenses,
    items,
  };
}

function computeNetWorthSummaryCard(
  ratios: FinancialHealthRatiosEntity,
  currentTransactions: readonly TrendTransactionSnapshot[],
): NetWorthSummaryCardEntity {
  const totalNetWorth = ratios.summary.netWorth;
  const totalAssets = ratios.summary.totalAssets;
  const totalRemainingDebt = ratios.summary.totalRemainingDebt;
  const liquidAmount = ratios.summary.totalDerivedLiquidAssets;
  const physicalAmount = ratios.summary.totalPhysicalAssets;

  let liquidSharePercent = 0;
  let physicalSharePercent = 0;
  if (totalAssets.isPositive()) {
    liquidSharePercent = computeExactPercent(liquidAmount, totalAssets) ?? 0;
    physicalSharePercent =
      Math.round((100 - liquidSharePercent + Number.EPSILON) * 100) / 100;
    if (physicalSharePercent < 0) {
      physicalSharePercent = 0;
    }
  }

  // Flow-derived period net worth delta (all INCOME minus all EXPENSE including RAB in periodYm)
  // because MVP has no historical monthly_wealth_snapshots table.
  let allPeriodExpenses = Money.zero();
  for (const tx of currentTransactions) {
    if (tx.type === "EXPENSE") {
      allPeriodExpenses = allPeriodExpenses.add(tx.amount);
    }
  }
  const periodFlowDelta = ratios.summary.totalIncome.subtract(allPeriodExpenses);
  const estimatedPreviousNetWorth = totalNetWorth.subtract(periodFlowDelta);

  let monthOverMonthChangePercent: number | null = null;
  if (estimatedPreviousNetWorth.isPositive()) {
    monthOverMonthChangePercent = computeExactPercent(
      periodFlowDelta,
      estimatedPreviousNetWorth,
    );
  }

  return {
    totalNetWorth,
    totalAssets,
    totalRemainingDebt,
    monthOverMonthChangeAmount: periodFlowDelta,
    monthOverMonthChangePercent,
    changeBasis: "FLOW_ESTIMATED",
    liquidAssets: {
      amount: liquidAmount,
      sharePercent: liquidSharePercent,
      cashAndBankAmount: ratios.summary.totalCashAndBank,
      investmentsAmount: ratios.summary.totalInvestmentValue,
    },
    physicalAssets: {
      amount: physicalAmount,
      sharePercent: physicalSharePercent,
    },
  };
}

export interface ComputeAnalyticsOptions {
  emergencyFundTargetMonths?: number;
  topInsightsLimit?: number;
}

/**
 * Pure domain aggregator for GET /api/v1/analytics/insights.
 */
export function computeInsightsReport(
  dataset: FamilyDashboardDataset,
  options?: ComputeAnalyticsOptions,
): InsightsReportEntity {
  const currentTransactions = dataset.trendTransactions.filter(
    (tx) => tx.periodYm === dataset.periodYm,
  );
  const previousTransactions = dataset.trendTransactions.filter(
    (tx) => tx.periodYm === dataset.previousPeriodYm,
  );

  const ratios = computeFinancialHealthRatios(
    {
      household: dataset.household,
      periodYm: dataset.periodYm,
      previousPeriodYm: dataset.previousPeriodYm,
      currentTransactions,
      previousTransactions,
      wealthDataset: dataset.wealthDataset,
    },
    {
      emergencyFundTargetMonths: options?.emergencyFundTargetMonths,
    },
  );

  const budgetRealization = aggregateMonthlyBudgetRealization({
    householdId: dataset.household.id,
    periodYm: dataset.periodYm,
    budget: dataset.budget,
    expenses: dataset.budgetExpenses,
  });

  const insights = evaluateInsights({
    periodYm: dataset.periodYm,
    ratios,
    budgetRealization,
  });

  return {
    householdId: dataset.household.id,
    householdName: dataset.household.name,
    baseCurrency: dataset.household.baseCurrency,
    periodYm: dataset.periodYm,
    counts: countInsightsBySeverity(insights),
    insights,
  };
}

/**
 * Pure domain aggregator for GET /api/v1/analytics/dashboard.
 * Composes Net Worth card, Monthly Cash Flow strip, compact 7 Financial Health Ratios,
 * prioritized Rule-Based Insights, Recent Transactions snapshot, and 3 Dashboard Charts.
 */
export function computeFamilyDashboard(
  dataset: FamilyDashboardDataset,
  options?: ComputeAnalyticsOptions,
): FamilyDashboardEntity {
  const currentTransactions = dataset.trendTransactions.filter(
    (tx) => tx.periodYm === dataset.periodYm,
  );
  const previousTransactions = dataset.trendTransactions.filter(
    (tx) => tx.periodYm === dataset.previousPeriodYm,
  );

  const ratios = computeFinancialHealthRatios(
    {
      household: dataset.household,
      periodYm: dataset.periodYm,
      previousPeriodYm: dataset.previousPeriodYm,
      currentTransactions,
      previousTransactions,
      wealthDataset: dataset.wealthDataset,
    },
    {
      emergencyFundTargetMonths: options?.emergencyFundTargetMonths,
    },
  );

  const budgetRealization = aggregateMonthlyBudgetRealization({
    householdId: dataset.household.id,
    periodYm: dataset.periodYm,
    budget: dataset.budget,
    expenses: dataset.budgetExpenses,
  });

  const allInsights = evaluateInsights({
    periodYm: dataset.periodYm,
    ratios,
    budgetRealization,
  });
  const insightsCounts = countInsightsBySeverity(allInsights);
  const topInsightsLimit =
    options?.topInsightsLimit ?? DEFAULT_TOP_INSIGHTS_LIMIT;

  const compactRatios: CompactRatioSummaryEntity[] = COMPACT_RATIO_ORDER.map(
    (key) => {
      const item = ratios.byKey[key];
      return {
        key: item.key,
        unit: item.unit,
        value: item.value,
        amount: item.amount,
        monthsCovered:
          item.key === "emergency_fund_ratio"
            ? (item.components.monthsCovered ?? null)
            : null,
        status: item.status,
        isComputable: item.isComputable,
      };
    },
  );

  return {
    householdId: dataset.household.id,
    householdName: dataset.household.name,
    baseCurrency: dataset.household.baseCurrency,
    periodYm: dataset.periodYm,
    previousPeriodYm: dataset.previousPeriodYm,
    unreadNotificationsCount: dataset.unreadNotificationsCount,
    netWorth: computeNetWorthSummaryCard(ratios, currentTransactions),
    cashFlow: {
      periodYm: dataset.periodYm,
      totalIncome: ratios.summary.totalIncome,
      totalExpenses: ratios.summary.totalExpenses,
      remainingSpendableBalance: ratios.summary.netCashFlow,
      totalDebtPayments: ratios.summary.totalDebtPayments,
      totalSavingsAndInvestments: ratios.summary.totalSavingsAndInvestments,
      remainingAfterDebt: ratios.summary.netCashFlowAfterDebt,
    },
    ratiosSummary: {
      healthScore: ratios.healthScore,
      maxScore: ratios.maxScore,
      healthScoreDelta: ratios.healthScoreDelta,
      overallStatus: ratios.overallStatus,
      statusCounts: ratios.statusCounts,
      items: compactRatios,
    },
    topInsights: allInsights.slice(0, topInsightsLimit),
    insightsCounts,
    recentTransactions: dataset.recentTransactions,
    charts: {
      budgetVsActual: computeBudgetVsActualChart(budgetRealization),
      incomeVsExpenseTrend: computeIncomeVsExpenseTrend(
        dataset.trendPeriods,
        dataset.trendTransactions,
      ),
      expenseDistributionByCategory: computeExpenseDistributionByCategory(
        dataset.periodYm,
        currentTransactions,
      ),
    },
  };
}
