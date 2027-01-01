import { computeNetWorthSummary } from "@/modules/wealth/domain/physical-asset.rules";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  FinancialHealthRatiosDataset,
  FinancialHealthRatiosEntity,
  FinancialRatioItemEntity,
  FinancialRatioKey,
  MonthlyFlowAggregates,
  RatioBenchmarkEntity,
  RatioEdgeCase,
  RatioStatus,
  RatioStatusCounts,
  RatioTransactionSnapshot,
  TopExpenseCategoryEntity,
} from "./ratios.entity";

const PERIOD_YM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const DEFAULT_EMERGENCY_FUND_TARGET_MONTHS = 6;
export const MIN_EMERGENCY_FUND_TARGET_MONTHS = 3;
export const MAX_EMERGENCY_FUND_TARGET_MONTHS = 12;

export const SAVINGS_TARGET_PERCENT = 20;
export const SAVINGS_WARNING_PERCENT = 10;
export const DSR_TARGET_PERCENT = 30;
export const DSR_WARNING_PERCENT = 35;
export const EXPENSE_TARGET_PERCENT = 50;
export const EXPENSE_WARNING_PERCENT = 60;
export const INVESTMENT_TARGET_PERCENT = 20;
export const INVESTMENT_WARNING_PERCENT = 10;
export const LIQUIDITY_MIN_TARGET_MONTHS = 3;
export const LIQUIDITY_IDEAL_TARGET_MONTHS = 6;

const STATUS_URGENCY_RANK: Record<RatioStatus, number> = {
  CRITICAL: 0,
  WARNING: 1,
  HEALTHY: 2,
  NO_DATA: 3,
};

const CANONICAL_RATIO_ORDER: Record<FinancialRatioKey, number> = {
  expense_ratio: 0,
  emergency_fund_ratio: 1,
  investment_ratio: 2,
  savings_ratio: 3,
  debt_service_ratio: 4,
  cash_flow_ratio: 5,
  liquidity_ratio: 6,
};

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

function roundTwoDecimals(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Exact percentage (rounded to 2 decimal places) using BigInt minor units.
 * Returns null if denominator <= 0.
 */
function computeExactPercent(numerator: Money, denominator: Money): number | null {
  const denMinor = denominator.toMinorUnits();
  if (denMinor <= 0n) {
    return null;
  }
  const bps = divideHalfAwayFromZero(numerator.toMinorUnits() * 10_000n, denMinor);
  return Number(bps) / 100;
}

/**
 * Exact multiplier (rounded to 2 decimal places) using BigInt minor units.
 * Returns null if denominator <= 0.
 */
function computeExactMultiplier(
  numerator: Money,
  denominator: Money,
): number | null {
  const denMinor = denominator.toMinorUnits();
  if (denMinor <= 0n) {
    return null;
  }
  const hundredths = divideHalfAwayFromZero(
    numerator.toMinorUnits() * 100n,
    denMinor,
  );
  return Number(hundredths) / 100;
}

function computeDeltaPercent(
  current: Money,
  previous: Money,
): number | null {
  const prevMinor = previous.toMinorUnits();
  if (prevMinor === 0n) {
    return null;
  }
  const absPrev = prevMinor < 0n ? -prevMinor : prevMinor;
  const diffMinor = current.toMinorUnits() - prevMinor;
  const bps = divideHalfAwayFromZero(diffMinor * 10_000n, absPrev);
  return Number(bps) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function interpolateLinear(
  value: number,
  fromMin: number,
  fromMax: number,
  toMin: number,
  toMax: number,
): number {
  if (fromMax === fromMin) {
    return toMax;
  }
  const t = clamp((value - fromMin) / (fromMax - fromMin), 0, 1);
  return toMin + t * (toMax - toMin);
}

export function isValidPeriodYm(value: string): boolean {
  return PERIOD_YM_REGEX.test(value);
}

export function assertValidPeriodYm(periodYm: string): void {
  if (!isValidPeriodYm(periodYm)) {
    throw new ValidationError(
      `Invalid period "${periodYm}". Expected format YYYY-MM`,
      [{ field: "period", message: "Must match YYYY-MM format" }],
      "INVALID_PERIOD_YM",
    );
  }
}

export function getPreviousPeriodYm(periodYm: string): string {
  assertValidPeriodYm(periodYm);
  const [yearStr, monthStr] = periodYm.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (month === 1) {
    return `${String(year - 1).padStart(4, "0")}-12`;
  }
  return `${String(year).padStart(4, "0")}-${String(month - 1).padStart(2, "0")}`;
}

export function getCurrentPeriodYm(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

/**
 * Pure aggregator for monthly cash-flow transactions (strictly excluding
 * TRANSFER, ADJUSTMENT, and Event/RAB expenses from regular monthly totals).
 */
export function aggregateMonthlyFlows(
  periodYm: string,
  transactions: readonly RatioTransactionSnapshot[],
): MonthlyFlowAggregates {
  let totalIncome = Money.zero();
  let totalExpenses = Money.zero();
  let totalSavings = Money.zero();
  let totalInvestmentsBuy = Money.zero();
  let totalDebtPayments = Money.zero();
  let relevantTxCount = 0;

  const expenseByCategory = new Map<
    string,
    { categoryId: string | null; categoryName: string; amount: Money }
  >();

  for (const tx of transactions) {
    switch (tx.type) {
      case "INCOME": {
        relevantTxCount += 1;
        totalIncome = totalIncome.add(tx.amount);
        break;
      }
      case "EXPENSE": {
        // Isolate Event / Project Budget (RAB) expenses from regular monthly ratios
        if (tx.eventBudgetId !== null) {
          break;
        }
        relevantTxCount += 1;
        totalExpenses = totalExpenses.add(tx.amount);

        const key = tx.categoryId ?? "__UNCATEGORIZED__";
        const existing = expenseByCategory.get(key);
        if (existing) {
          existing.amount = existing.amount.add(tx.amount);
        } else {
          expenseByCategory.set(key, {
            categoryId: tx.categoryId,
            categoryName: tx.categoryName ?? "Uncategorized",
            amount: tx.amount,
          });
        }
        break;
      }
      case "SAVING": {
        relevantTxCount += 1;
        totalSavings = totalSavings.add(tx.amount);
        break;
      }
      case "INVEST": {
        // Only BUY investments count toward monthly savings & investments contribution
        const isBuy =
          tx.investmentAction !== null
            ? tx.investmentAction === "BUY"
            : tx.accountSourceId !== null;
        if (isBuy) {
          relevantTxCount += 1;
          totalInvestmentsBuy = totalInvestmentsBuy.add(tx.amount);
        }
        break;
      }
      case "DEBT_PAYMENT": {
        relevantTxCount += 1;
        totalDebtPayments = totalDebtPayments.add(tx.amount);
        break;
      }
      case "TRANSFER":
      case "ADJUSTMENT": {
        // Neutral to monthly Income, Expense, Debt, and Savings ratios
        break;
      }
    }
  }

  const totalSavingsAndInvestments = totalSavings.add(totalInvestmentsBuy);
  const netCashFlow = totalIncome.subtract(totalExpenses);
  const netCashFlowAfterDebt = netCashFlow.subtract(totalDebtPayments);

  const topExpenseCategories: TopExpenseCategoryEntity[] = Array.from(
    expenseByCategory.values(),
  )
    .sort((a, b) => {
      if (b.amount.greaterThan(a.amount)) return 1;
      if (a.amount.greaterThan(b.amount)) return -1;
      return a.categoryName.localeCompare(b.categoryName);
    })
    .slice(0, 3)
    .map((entry) => ({
      categoryId: entry.categoryId,
      categoryName: entry.categoryName,
      amount: entry.amount,
      sharePercent: computeExactPercent(entry.amount, totalExpenses) ?? 0,
    }));

  return {
    periodYm,
    transactionCount: relevantTxCount,
    totalIncome,
    totalExpenses,
    totalSavings,
    totalInvestmentsBuy,
    totalSavingsAndInvestments,
    totalDebtPayments,
    netCashFlow,
    netCashFlowAfterDebt,
    topExpenseCategories,
  };
}

interface WealthStocksSnapshot {
  totalCashAndBank: Money;
  totalEmergencyFund: Money;
  totalInvestmentValue: Money;
  totalDerivedLiquidAssets: Money;
  totalPhysicalAssets: Money;
  totalAssets: Money;
  totalRemainingDebt: Money;
  netWorth: Money;
}

interface EvaluatedSinglePeriod {
  byKey: Record<FinancialRatioKey, FinancialRatioItemEntity>;
  healthScore: number | null;
  overallStatus: RatioStatus;
  statusCounts: RatioStatusCounts;
}

function evaluateSavingsRatio(
  flow: MonthlyFlowAggregates,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "GT",
    targetValue: SAVINGS_TARGET_PERCENT,
    minTargetValue: SAVINGS_TARGET_PERCENT,
    maxTargetValue: null,
    warningThreshold: SAVINGS_WARNING_PERCENT,
    unit: "PERCENT",
  };

  const numerator = flow.totalSavingsAndInvestments;
  const denominator = flow.totalIncome;

  if (!denominator.isPositive()) {
    return {
      key: "savings_ratio",
      unit: "PERCENT",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: "NO_DATA",
      score: null,
      isComputable: false,
      edgeCase: "ZERO_INCOME",
      benchmark,
      components: {
        numerator,
        denominator,
        targetAmount: null,
        shortfallAmount: null,
      },
    };
  }

  const value = computeExactPercent(numerator, denominator) ?? 0;
  const targetAmount = denominator.multiply(SAVINGS_TARGET_PERCENT).divide(100);
  const rawShortfall = targetAmount.subtract(numerator);
  const shortfallAmount = rawShortfall.isPositive()
    ? rawShortfall
    : Money.zero();

  let status: RatioStatus;
  let score: number;
  if (value > SAVINGS_TARGET_PERCENT) {
    status = "HEALTHY";
    score = 100;
  } else if (value >= SAVINGS_WARNING_PERCENT) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(
        value,
        SAVINGS_WARNING_PERCENT,
        SAVINGS_TARGET_PERCENT,
        55,
        92,
      ),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(value, 0, SAVINGS_WARNING_PERCENT, 0, 50),
    );
  }

  return {
    key: "savings_ratio",
    unit: "PERCENT",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator,
      denominator,
      targetAmount,
      shortfallAmount,
    },
  };
}

function evaluateDebtServiceRatio(
  flow: MonthlyFlowAggregates,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "LT",
    targetValue: DSR_TARGET_PERCENT,
    minTargetValue: null,
    maxTargetValue: DSR_TARGET_PERCENT,
    warningThreshold: DSR_WARNING_PERCENT,
    unit: "PERCENT",
  };

  const numerator = flow.totalDebtPayments;
  const denominator = flow.totalIncome;

  if (!denominator.isPositive()) {
    const hasOutflow = numerator.isPositive();
    return {
      key: "debt_service_ratio",
      unit: "PERCENT",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: hasOutflow ? "CRITICAL" : "NO_DATA",
      score: hasOutflow ? 0 : null,
      isComputable: false,
      edgeCase: hasOutflow ? "ZERO_INCOME_WITH_OUTFLOW" : "ZERO_INCOME",
      benchmark,
      components: {
        numerator,
        denominator,
        targetAmount: null,
        shortfallAmount: null,
      },
    };
  }

  const value = computeExactPercent(numerator, denominator) ?? 0;
  const targetAmount = denominator.multiply(DSR_TARGET_PERCENT).divide(100);

  let status: RatioStatus;
  let score: number;
  if (value < DSR_TARGET_PERCENT) {
    status = "HEALTHY";
    score = 100;
  } else if (value <= DSR_WARNING_PERCENT) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(
        value,
        DSR_TARGET_PERCENT,
        DSR_WARNING_PERCENT,
        80,
        55,
      ),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(value, DSR_WARNING_PERCENT, 60, 50, 0),
    );
  }

  return {
    key: "debt_service_ratio",
    unit: "PERCENT",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator,
      denominator,
      targetAmount,
      shortfallAmount: null,
    },
  };
}

function evaluateExpenseRatio(
  flow: MonthlyFlowAggregates,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "LTE",
    targetValue: EXPENSE_TARGET_PERCENT,
    minTargetValue: null,
    maxTargetValue: EXPENSE_TARGET_PERCENT,
    warningThreshold: EXPENSE_WARNING_PERCENT,
    unit: "PERCENT",
  };

  const numerator = flow.totalExpenses;
  const denominator = flow.totalIncome;

  if (!denominator.isPositive()) {
    const hasOutflow = numerator.isPositive();
    return {
      key: "expense_ratio",
      unit: "PERCENT",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: hasOutflow ? "CRITICAL" : "NO_DATA",
      score: hasOutflow ? 0 : null,
      isComputable: false,
      edgeCase: hasOutflow ? "ZERO_INCOME_WITH_OUTFLOW" : "ZERO_INCOME",
      benchmark,
      components: {
        numerator,
        denominator,
        targetAmount: null,
        shortfallAmount: null,
        topExpenseCategories: flow.topExpenseCategories,
      },
    };
  }

  const value = computeExactPercent(numerator, denominator) ?? 0;
  const targetAmount = denominator.multiply(EXPENSE_TARGET_PERCENT).divide(100);

  let status: RatioStatus;
  let score: number;
  if (value <= EXPENSE_TARGET_PERCENT) {
    status = "HEALTHY";
    score = 100;
  } else if (value <= EXPENSE_WARNING_PERCENT) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(
        value,
        EXPENSE_TARGET_PERCENT,
        EXPENSE_WARNING_PERCENT,
        80,
        55,
      ),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(value, EXPENSE_WARNING_PERCENT, 100, 50, 0),
    );
  }

  return {
    key: "expense_ratio",
    unit: "PERCENT",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator,
      denominator,
      targetAmount,
      shortfallAmount: null,
      topExpenseCategories: flow.topExpenseCategories,
    },
  };
}

function evaluateEmergencyFundRatio(
  flow: MonthlyFlowAggregates,
  stocks: WealthStocksSnapshot,
  targetMonths: number,
): FinancialRatioItemEntity {
  const minTargetMonths = Math.min(MIN_EMERGENCY_FUND_TARGET_MONTHS, targetMonths);
  const warningMonthsThreshold =
    targetMonths > MIN_EMERGENCY_FUND_TARGET_MONTHS
      ? MIN_EMERGENCY_FUND_TARGET_MONTHS
      : roundTwoDecimals(targetMonths / 2);

  const benchmark: RatioBenchmarkEntity = {
    operator: "GTE",
    targetValue: 1,
    minTargetValue: roundTwoDecimals(minTargetMonths / targetMonths),
    maxTargetValue: 1,
    warningThreshold: roundTwoDecimals(warningMonthsThreshold / targetMonths),
    unit: "MULTIPLIER",
  };

  const emergencyFund = stocks.totalEmergencyFund;
  const monthlyExpenses = flow.totalExpenses;

  if (!monthlyExpenses.isPositive()) {
    const hasReserve = emergencyFund.isPositive();
    return {
      key: "emergency_fund_ratio",
      unit: "MULTIPLIER",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: hasReserve ? "HEALTHY" : "NO_DATA",
      score: hasReserve ? 100 : null,
      isComputable: false,
      edgeCase: hasReserve
        ? "ZERO_EXPENSE_WITH_RESERVE"
        : "ZERO_EXPENSE_AND_ZERO_RESERVE",
      benchmark,
      components: {
        numerator: emergencyFund,
        denominator: Money.zero(),
        targetAmount: Money.zero(),
        shortfallAmount: Money.zero(),
        monthsCovered: null,
        previousMonthsCovered: null,
        deltaMonthsCovered: null,
        targetMonths,
        minTargetMonths,
        shortfallMonths: hasReserve ? 0 : null,
      },
    };
  }

  const targetAmount = monthlyExpenses.multiply(targetMonths);
  const value = computeExactMultiplier(emergencyFund, targetAmount) ?? 0;
  const monthsCovered =
    computeExactMultiplier(emergencyFund, monthlyExpenses) ?? 0;
  const rawShortfall = targetAmount.subtract(emergencyFund);
  const shortfallAmount = rawShortfall.isPositive()
    ? rawShortfall
    : Money.zero();
  const shortfallMonths =
    monthsCovered >= targetMonths
      ? 0
      : roundTwoDecimals(targetMonths - monthsCovered);

  let status: RatioStatus;
  let score: number;
  if (emergencyFund.greaterThanOrEqual(targetAmount)) {
    status = "HEALTHY";
    score = 100;
  } else if (monthsCovered >= warningMonthsThreshold) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(monthsCovered, warningMonthsThreshold, targetMonths, 55, 90),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(monthsCovered, 0, warningMonthsThreshold, 0, 50),
    );
  }

  return {
    key: "emergency_fund_ratio",
    unit: "MULTIPLIER",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator: emergencyFund,
      denominator: targetAmount,
      targetAmount,
      shortfallAmount,
      monthsCovered,
      previousMonthsCovered: null,
      deltaMonthsCovered: null,
      targetMonths,
      minTargetMonths,
      shortfallMonths,
    },
  };
}

function evaluateInvestmentRatio(
  stocks: WealthStocksSnapshot,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "GTE",
    targetValue: INVESTMENT_TARGET_PERCENT,
    minTargetValue: INVESTMENT_TARGET_PERCENT,
    maxTargetValue: null,
    warningThreshold: INVESTMENT_WARNING_PERCENT,
    unit: "PERCENT",
  };

  const numerator = stocks.totalInvestmentValue;
  const denominator = stocks.totalAssets;

  if (!denominator.isPositive()) {
    return {
      key: "investment_ratio",
      unit: "PERCENT",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: "NO_DATA",
      score: null,
      isComputable: false,
      edgeCase: "ZERO_ASSETS",
      benchmark,
      components: {
        numerator,
        denominator,
        targetAmount: null,
        shortfallAmount: null,
      },
    };
  }

  const value = computeExactPercent(numerator, denominator) ?? 0;
  const targetAmount = denominator
    .multiply(INVESTMENT_TARGET_PERCENT)
    .divide(100);
  const rawShortfall = targetAmount.subtract(numerator);
  const shortfallAmount = rawShortfall.isPositive()
    ? rawShortfall
    : Money.zero();

  let status: RatioStatus;
  let score: number;
  if (value >= INVESTMENT_TARGET_PERCENT) {
    status = "HEALTHY";
    score = 100;
  } else if (value >= INVESTMENT_WARNING_PERCENT) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(
        value,
        INVESTMENT_WARNING_PERCENT,
        INVESTMENT_TARGET_PERCENT,
        55,
        90,
      ),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(value, 0, INVESTMENT_WARNING_PERCENT, 0, 50),
    );
  }

  return {
    key: "investment_ratio",
    unit: "PERCENT",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator,
      denominator,
      targetAmount,
      shortfallAmount,
    },
  };
}

function evaluateCashFlowRatio(
  flow: MonthlyFlowAggregates,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "POSITIVE",
    targetValue: 0,
    minTargetValue: 0,
    maxTargetValue: null,
    warningThreshold: 0,
    unit: "CURRENCY",
  };

  const netCashFlow = flow.netCashFlow;
  const hasActivity =
    flow.totalIncome.isPositive() || flow.totalExpenses.isPositive();
  const cashFlowMarginPercent = computeExactPercent(
    netCashFlow,
    flow.totalIncome,
  );

  if (!hasActivity) {
    return {
      key: "cash_flow_ratio",
      unit: "CURRENCY",
      value: 0,
      amount: Money.zero(),
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: "NO_DATA",
      score: null,
      isComputable: true,
      edgeCase: "NO_ACTIVITY",
      benchmark,
      components: {
        numerator: flow.totalIncome,
        denominator: flow.totalExpenses,
        targetAmount: Money.zero(),
        shortfallAmount: Money.zero(),
        cashFlowMarginPercent: null,
        netCashFlowAfterDebt: flow.netCashFlowAfterDebt,
      },
    };
  }

  let status: RatioStatus;
  let score: number;
  if (netCashFlow.isPositive()) {
    status = "HEALTHY";
    score = 100;
  } else if (netCashFlow.isZero()) {
    status = "WARNING";
    score = 60;
  } else {
    status = "CRITICAL";
    if (flow.totalIncome.isPositive()) {
      const deficitRatio =
        computeExactPercent(netCashFlow.abs(), flow.totalIncome) ?? 100;
      score = Math.round(interpolateLinear(deficitRatio, 0, 50, 45, 0));
    } else {
      score = 0;
    }
  }

  return {
    key: "cash_flow_ratio",
    unit: "CURRENCY",
    value: netCashFlow.toNumber(),
    amount: netCashFlow,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator: flow.totalIncome,
      denominator: flow.totalExpenses,
      targetAmount: Money.zero(),
      shortfallAmount: netCashFlow.isNegative()
        ? netCashFlow.abs()
        : Money.zero(),
      cashFlowMarginPercent,
      netCashFlowAfterDebt: flow.netCashFlowAfterDebt,
    },
  };
}

function evaluateLiquidityRatio(
  flow: MonthlyFlowAggregates,
  stocks: WealthStocksSnapshot,
): FinancialRatioItemEntity {
  const benchmark: RatioBenchmarkEntity = {
    operator: "GTE",
    targetValue: LIQUIDITY_IDEAL_TARGET_MONTHS,
    minTargetValue: LIQUIDITY_MIN_TARGET_MONTHS,
    maxTargetValue: LIQUIDITY_IDEAL_TARGET_MONTHS,
    warningThreshold: LIQUIDITY_MIN_TARGET_MONTHS,
    unit: "MULTIPLIER",
  };

  const liquidAssets = stocks.totalDerivedLiquidAssets;
  const monthlyExpenses = flow.totalExpenses;

  if (!monthlyExpenses.isPositive()) {
    const hasReserve = liquidAssets.isPositive();
    return {
      key: "liquidity_ratio",
      unit: "MULTIPLIER",
      value: null,
      amount: null,
      previousValue: null,
      previousAmount: null,
      delta: null,
      deltaAmount: null,
      deltaPercent: null,
      isDeltaFavorable: null,
      status: hasReserve ? "HEALTHY" : "NO_DATA",
      score: hasReserve ? 100 : null,
      isComputable: false,
      edgeCase: hasReserve
        ? "ZERO_EXPENSE_WITH_RESERVE"
        : "ZERO_EXPENSE_AND_ZERO_RESERVE",
      benchmark,
      components: {
        numerator: liquidAssets,
        denominator: Money.zero(),
        targetAmount: Money.zero(),
        shortfallAmount: Money.zero(),
      },
    };
  }

  const value = computeExactMultiplier(liquidAssets, monthlyExpenses) ?? 0;
  const targetAmount = monthlyExpenses.multiply(LIQUIDITY_IDEAL_TARGET_MONTHS);
  const rawShortfall = targetAmount.subtract(liquidAssets);
  const shortfallAmount = rawShortfall.isPositive()
    ? rawShortfall
    : Money.zero();

  let status: RatioStatus;
  let score: number;
  if (value >= LIQUIDITY_IDEAL_TARGET_MONTHS) {
    status = "HEALTHY";
    score = 100;
  } else if (value >= LIQUIDITY_MIN_TARGET_MONTHS) {
    status = "WARNING";
    score = Math.round(
      interpolateLinear(
        value,
        LIQUIDITY_MIN_TARGET_MONTHS,
        LIQUIDITY_IDEAL_TARGET_MONTHS,
        55,
        90,
      ),
    );
  } else {
    status = "CRITICAL";
    score = Math.round(
      interpolateLinear(value, 0, LIQUIDITY_MIN_TARGET_MONTHS, 0, 50),
    );
  }

  return {
    key: "liquidity_ratio",
    unit: "MULTIPLIER",
    value,
    amount: null,
    previousValue: null,
    previousAmount: null,
    delta: null,
    deltaAmount: null,
    deltaPercent: null,
    isDeltaFavorable: null,
    status,
    score,
    isComputable: true,
    edgeCase: null,
    benchmark,
    components: {
      numerator: liquidAssets,
      denominator: monthlyExpenses,
      targetAmount,
      shortfallAmount,
    },
  };
}

function evaluateSinglePeriod(
  flow: MonthlyFlowAggregates,
  stocks: WealthStocksSnapshot,
  emergencyFundTargetMonths: number,
): EvaluatedSinglePeriod {
  const byKey: Record<FinancialRatioKey, FinancialRatioItemEntity> = {
    savings_ratio: evaluateSavingsRatio(flow),
    debt_service_ratio: evaluateDebtServiceRatio(flow),
    expense_ratio: evaluateExpenseRatio(flow),
    emergency_fund_ratio: evaluateEmergencyFundRatio(
      flow,
      stocks,
      emergencyFundTargetMonths,
    ),
    investment_ratio: evaluateInvestmentRatio(stocks),
    cash_flow_ratio: evaluateCashFlowRatio(flow),
    liquidity_ratio: evaluateLiquidityRatio(flow, stocks),
  };

  const statusCounts: RatioStatusCounts = {
    critical: 0,
    warning: 0,
    healthy: 0,
    noData: 0,
  };

  let totalScore = 0;
  let scoredCount = 0;

  for (const item of Object.values(byKey)) {
    switch (item.status) {
      case "CRITICAL":
        statusCounts.critical += 1;
        break;
      case "WARNING":
        statusCounts.warning += 1;
        break;
      case "HEALTHY":
        statusCounts.healthy += 1;
        break;
      case "NO_DATA":
        statusCounts.noData += 1;
        break;
    }

    if (item.score !== null) {
      totalScore += item.score;
      scoredCount += 1;
    }
  }

  const healthScore =
    scoredCount > 0 ? Math.round(totalScore / scoredCount) : null;

  let overallStatus: RatioStatus;
  if (healthScore === null) {
    overallStatus = "NO_DATA";
  } else if (healthScore >= 75 && statusCounts.critical <= 1) {
    overallStatus = "HEALTHY";
  } else if (healthScore >= 50 && statusCounts.critical <= 3) {
    overallStatus = "WARNING";
  } else {
    overallStatus = "CRITICAL";
  }

  return {
    byKey,
    healthScore,
    overallStatus,
    statusCounts,
  };
}

function isLowerBetterRatio(key: FinancialRatioKey): boolean {
  return key === "debt_service_ratio" || key === "expense_ratio";
}

function attachPeriodComparison(
  current: FinancialRatioItemEntity,
  previous: FinancialRatioItemEntity,
  previousHasFlowActivity: boolean,
): FinancialRatioItemEntity {
  // Without flow activity in the previous period, skip MoM comparisons to avoid misleading deltas
  if (!previousHasFlowActivity) {
    return current;
  }

  // Investment Ratio uses current live stock valuations for both numerator and denominator
  // (no historical asset snapshot table in MVP schema), so MoM delta is null.
  if (current.key === "investment_ratio") {
    return current;
  }

  const lowerIsBetter = isLowerBetterRatio(current.key);

  if (current.unit === "CURRENCY") {
    if (
      current.amount === null ||
      previous.amount === null ||
      previous.status === "NO_DATA"
    ) {
      return current;
    }
    const deltaAmount = current.amount.subtract(previous.amount);
    const delta = deltaAmount.toNumber();
    const deltaPercent = computeDeltaPercent(current.amount, previous.amount);
    const isDeltaFavorable = deltaAmount.isZero()
      ? null
      : deltaAmount.isPositive();

    return {
      ...current,
      previousValue: previous.value,
      previousAmount: previous.amount,
      delta,
      deltaAmount,
      deltaPercent,
      isDeltaFavorable,
    };
  }

  const previousValue = previous.value;
  let delta: number | null = null;
  let isDeltaFavorable: boolean | null = null;

  if (current.value !== null && previousValue !== null) {
    delta = roundTwoDecimals(current.value - previousValue);
    if (delta !== 0) {
      isDeltaFavorable = lowerIsBetter ? delta < 0 : delta > 0;
    }
  }

  const updatedComponents = { ...current.components };
  if (current.key === "emergency_fund_ratio") {
    const currMonths = current.components.monthsCovered ?? null;
    const prevMonths = previous.components.monthsCovered ?? null;
    updatedComponents.previousMonthsCovered = prevMonths;
    updatedComponents.deltaMonthsCovered =
      currMonths !== null && prevMonths !== null
        ? roundTwoDecimals(currMonths - prevMonths)
        : null;
  }

  return {
    ...current,
    previousValue,
    delta,
    isDeltaFavorable,
    components: updatedComponents,
  };
}

export interface ComputeFinancialHealthRatiosOptions {
  emergencyFundTargetMonths?: number;
}

/**
 * Pure domain calculator for MSFinance's 7 Financial Health Ratios Engine.
 * Zero Prisma / Next.js / React imports; uses exact Money (BigInt) math.
 */
export function computeFinancialHealthRatios(
  dataset: FinancialHealthRatiosDataset,
  options?: ComputeFinancialHealthRatiosOptions,
): FinancialHealthRatiosEntity {
  assertValidPeriodYm(dataset.periodYm);
  assertValidPeriodYm(dataset.previousPeriodYm);

  const targetMonths =
    options?.emergencyFundTargetMonths ?? DEFAULT_EMERGENCY_FUND_TARGET_MONTHS;
  if (
    !Number.isInteger(targetMonths) ||
    targetMonths < MIN_EMERGENCY_FUND_TARGET_MONTHS ||
    targetMonths > MAX_EMERGENCY_FUND_TARGET_MONTHS
  ) {
    throw new ValidationError(
      `emergencyFundMonths must be an integer between ${MIN_EMERGENCY_FUND_TARGET_MONTHS} and ${MAX_EMERGENCY_FUND_TARGET_MONTHS}`,
      [
        {
          field: "emergencyFundMonths",
          message: `Must be an integer between ${MIN_EMERGENCY_FUND_TARGET_MONTHS} and ${MAX_EMERGENCY_FUND_TARGET_MONTHS}`,
        },
      ],
      "INVALID_EMERGENCY_FUND_MONTHS",
    );
  }

  const currentFlow = aggregateMonthlyFlows(
    dataset.periodYm,
    dataset.currentTransactions,
  );
  const previousFlow = aggregateMonthlyFlows(
    dataset.previousPeriodYm,
    dataset.previousTransactions,
  );

  const netWorthSummary = computeNetWorthSummary(dataset.wealthDataset);
  const stocks: WealthStocksSnapshot = {
    totalCashAndBank: netWorthSummary.derivedLiquidAssets.totalCashAndBank,
    totalEmergencyFund: netWorthSummary.derivedLiquidAssets.totalEmergencyFund,
    totalInvestmentValue: netWorthSummary.derivedLiquidAssets.totalInvestments,
    totalDerivedLiquidAssets: netWorthSummary.totalDerivedLiquidAssets,
    totalPhysicalAssets: netWorthSummary.totalPhysicalAssets,
    totalAssets: netWorthSummary.totalAssets,
    totalRemainingDebt: netWorthSummary.totalRemainingDebt,
    netWorth: netWorthSummary.netWorth,
  };

  const currentEval = evaluateSinglePeriod(currentFlow, stocks, targetMonths);
  const previousEval = evaluateSinglePeriod(previousFlow, stocks, targetMonths);
  const previousHasFlowActivity = previousFlow.transactionCount > 0;

  const enrichedByKey = {} as Record<FinancialRatioKey, FinancialRatioItemEntity>;
  for (const key of Object.keys(currentEval.byKey) as FinancialRatioKey[]) {
    enrichedByKey[key] = attachPeriodComparison(
      currentEval.byKey[key],
      previousEval.byKey[key],
      previousHasFlowActivity,
    );
  }

  const ratios = Object.values(enrichedByKey).sort((a, b) => {
    const rankDiff =
      STATUS_URGENCY_RANK[a.status] - STATUS_URGENCY_RANK[b.status];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return CANONICAL_RATIO_ORDER[a.key] - CANONICAL_RATIO_ORDER[b.key];
  });

  const previousHealthScore = previousHasFlowActivity
    ? previousEval.healthScore
    : null;
  const healthScoreDelta =
    currentEval.healthScore !== null && previousHealthScore !== null
      ? currentEval.healthScore - previousHealthScore
      : null;

  return {
    householdId: dataset.household.id,
    householdName: dataset.household.name,
    baseCurrency: dataset.household.baseCurrency,
    periodYm: dataset.periodYm,
    previousPeriodYm: dataset.previousPeriodYm,
    healthScore: currentEval.healthScore,
    maxScore: 100,
    previousHealthScore,
    healthScoreDelta,
    overallStatus: currentEval.overallStatus,
    statusCounts: currentEval.statusCounts,
    summary: {
      totalIncome: currentFlow.totalIncome,
      totalExpenses: currentFlow.totalExpenses,
      totalSavings: currentFlow.totalSavings,
      totalInvestmentsBuy: currentFlow.totalInvestmentsBuy,
      totalSavingsAndInvestments: currentFlow.totalSavingsAndInvestments,
      totalDebtPayments: currentFlow.totalDebtPayments,
      netCashFlow: currentFlow.netCashFlow,
      netCashFlowAfterDebt: currentFlow.netCashFlowAfterDebt,
      totalCashAndBank: stocks.totalCashAndBank,
      totalEmergencyFund: stocks.totalEmergencyFund,
      totalInvestmentValue: stocks.totalInvestmentValue,
      totalDerivedLiquidAssets: stocks.totalDerivedLiquidAssets,
      totalPhysicalAssets: stocks.totalPhysicalAssets,
      totalAssets: stocks.totalAssets,
      totalRemainingDebt: stocks.totalRemainingDebt,
      netWorth: stocks.netWorth,
      previousPeriod: {
        periodYm: previousFlow.periodYm,
        totalIncome: previousFlow.totalIncome,
        totalExpenses: previousFlow.totalExpenses,
        totalSavings: previousFlow.totalSavings,
        totalInvestmentsBuy: previousFlow.totalInvestmentsBuy,
        totalSavingsAndInvestments: previousFlow.totalSavingsAndInvestments,
        totalDebtPayments: previousFlow.totalDebtPayments,
        netCashFlow: previousFlow.netCashFlow,
      },
    },
    ratios,
    byKey: enrichedByKey,
  };
}
