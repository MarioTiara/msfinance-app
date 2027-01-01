import { describe, expect, it } from "vitest";
import type {
  FamilyDashboardDataset,
  RecentTransactionSnapshot,
  TrendTransactionSnapshot,
} from "@/modules/analytics/domain/insights.entity";
import {
  buildTrendPeriods,
  computeFamilyDashboard,
  computeInsightsReport,
} from "@/modules/analytics/domain/insights.rules";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  BudgetExpenseEntry,
  MonthlyBudgetEntity,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type { PhysicalAssetEntity } from "@/modules/wealth/domain/physical-asset.entity";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

const NOW = new Date("2026-12-15T10:00:00.000Z");

function makeAccount(
  overrides: Partial<Omit<AccountEntity, "balance">> & {
    id: string;
    balance: string;
  },
): AccountEntity {
  const { id, balance, ...rest } = overrides;
  return {
    id,
    householdId: "hh-1",
    ownerMemberId: "mem-1",
    name: `Account ${id}`,
    type: "BANK",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.fromString(balance),
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...rest,
  };
}

function makeInvestment(
  overrides: Partial<
    Omit<InvestmentWithTransactionEntity, "unitPrice" | "totalAmount">
  > & {
    id: string;
    tickerOrName: string;
    units: string;
    unitPrice: string;
    totalAmount: string;
  },
): InvestmentWithTransactionEntity {
  const { id, tickerOrName, units, unitPrice, totalAmount, ...rest } =
    overrides;
  return {
    id,
    householdId: "hh-1",
    transactionId: `tx-${id}`,
    instrumentType: "STOCK",
    tickerOrName,
    action: "BUY",
    units,
    unitPrice: Money.fromString(unitPrice),
    fee: Money.zero(),
    totalAmount: Money.fromString(totalAmount),
    financialTargetId: null,
    createdAt: NOW,
    updatedAt: NOW,
    transactionDate: NOW,
    periodYm: "2026-12",
    memberId: "mem-1",
    accountSourceId: "acc-bank",
    accountDestId: null,
    note: null,
    ...rest,
  };
}

function makeMarketValue(
  tickerOrName: string,
  currentPrice: string,
): AssetMarketValueEntity {
  return {
    id: `mv-${tickerOrName}`,
    householdId: "hh-1",
    instrumentType: "STOCK",
    tickerOrName,
    currentPrice: Money.fromString(currentPrice),
    updatedAt: NOW,
  };
}

function makePhysicalAsset(
  id: string,
  currentValue: string,
): PhysicalAssetEntity {
  return {
    id,
    householdId: "hh-1",
    assetType: "PROPERTY",
    name: `Asset ${id}`,
    detail: null,
    acquisitionValue: Money.fromString(currentValue),
    currentValue: Money.fromString(currentValue),
    annualDepreciationRate: null,
    annualAppreciationRate: null,
    annualTaxAmount: null,
    financialTargetId: null,
    acquiredAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeTrendTx(
  overrides: Partial<Omit<TrendTransactionSnapshot, "amount">> & {
    id: string;
    periodYm: string;
    type: TrendTransactionSnapshot["type"];
    amount: string;
  },
): TrendTransactionSnapshot {
  const { id, periodYm, type, amount, ...rest } = overrides;
  return {
    id,
    periodYm,
    type,
    amount: Money.fromString(amount),
    categoryId: null,
    categoryName: null,
    parentCategoryId: null,
    eventBudgetId: null,
    accountSourceId: null,
    investmentAction: null,
    ...rest,
  };
}

function makeBudgetExpense(
  overrides: Partial<Omit<BudgetExpenseEntry, "amount">> & {
    transactionId: string;
    amount: string;
  },
): BudgetExpenseEntry {
  const { transactionId, amount, ...rest } = overrides;
  return {
    transactionId,
    memberId: "mem-1",
    memberName: "Mario",
    categoryId: null,
    categoryName: null,
    parentCategoryId: null,
    categoryIsActive: true,
    amount: Money.fromString(amount),
    ...rest,
  };
}

function makeBudget(
  items: Array<{
    id: string;
    categoryId: string;
    categoryName: string;
    plannedAmount: string;
  }>,
): MonthlyBudgetEntity {
  return {
    id: "bud-1",
    householdId: "hh-1",
    periodYm: "2026-12",
    sourcePeriodYm: null,
    createdAt: NOW,
    updatedAt: NOW,
    items: items.map((item) => ({
      id: item.id,
      householdId: "hh-1",
      budgetId: "bud-1",
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      parentCategoryId: null,
      categoryIsActive: true,
      isSinkingFund: false,
      plannedAmount: Money.fromString(item.plannedAmount),
      note: null,
      createdAt: NOW,
      updatedAt: NOW,
    })),
  };
}

function makeBaseDataset(
  overrides?: Partial<FamilyDashboardDataset>,
): FamilyDashboardDataset {
  return {
    household: {
      id: "hh-1",
      name: "Keluarga Mario & Sintia",
      baseCurrency: "IDR",
    },
    periodYm: "2026-12",
    previousPeriodYm: "2026-11",
    trendPeriods: ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"],
    trendTransactions: [],
    budget: null,
    budgetExpenses: [],
    wealthDataset: {
      accounts: [],
      investments: [],
      marketValues: [],
      physicalAssets: [],
      loans: [],
    },
    recentTransactions: [],
    unreadNotificationsCount: 0,
    ...overrides,
  };
}

describe("Rule-Based Insights & Family Dashboard Aggregations (unit)", () => {
  it("builds chronological trend periods including year rollover and rejects invalid lengths", () => {
    expect(buildTrendPeriods("2026-03", 4)).toEqual([
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    expect(() => buildTrendPeriods("2026-03", 1)).toThrow(ValidationError);
    expect(() => buildTrendPeriods("2026-03", 13)).toThrow(ValidationError);
  });

  it("triggers budget warnings (>=80%), over-budget (>100%), unbudgeted expenses, low Savings Ratio, and high DSR with severity sorting", () => {
    // Income: 20,000,000
    // Regular Expenses:
    //   - Transport (Planned 1,500,000, Actual 1,275,000 => 85% WARNING)
    //   - Dining Out (Planned 1,000,000, Actual 1,250,000 => 125% CRITICAL, +25% over-budget)
    //   - Gifts (Unbudgeted, Actual 500,000 => WARNING)
    //   - Groceries (Planned 4,000,000, Actual 2,000,000 => 50% OK, no alert)
    // Savings: 1,500,000 => 7.5% (<10% CRITICAL Savings Ratio)
    // Debt Payment: 7,500,000 => 37.5% (>35% CRITICAL DSR)
    const dataset = makeBaseDataset({
      trendTransactions: [
        makeTrendTx({
          id: "inc-1",
          periodYm: "2026-12",
          type: "INCOME",
          amount: "20000000.00",
        }),
        makeTrendTx({
          id: "exp-transport",
          periodYm: "2026-12",
          type: "EXPENSE",
          amount: "1275000.00",
          categoryId: "cat-transport",
          categoryName: "Transportasi",
        }),
        makeTrendTx({
          id: "exp-dining",
          periodYm: "2026-12",
          type: "EXPENSE",
          amount: "1250000.00",
          categoryId: "cat-dining",
          categoryName: "Makan di Luar",
        }),
        makeTrendTx({
          id: "exp-gifts",
          periodYm: "2026-12",
          type: "EXPENSE",
          amount: "500000.00",
          categoryId: "cat-gifts",
          categoryName: "Hadiah",
        }),
        makeTrendTx({
          id: "exp-groceries",
          periodYm: "2026-12",
          type: "EXPENSE",
          amount: "2000000.00",
          categoryId: "cat-groceries",
          categoryName: "Groceries",
        }),
        makeTrendTx({
          id: "sav-1",
          periodYm: "2026-12",
          type: "SAVING",
          amount: "1500000.00",
        }),
        makeTrendTx({
          id: "debt-1",
          periodYm: "2026-12",
          type: "DEBT_PAYMENT",
          amount: "7500000.00",
        }),
      ],
      budget: makeBudget([
        {
          id: "bi-1",
          categoryId: "cat-transport",
          categoryName: "Transportasi",
          plannedAmount: "1500000.00",
        },
        {
          id: "bi-2",
          categoryId: "cat-dining",
          categoryName: "Makan di Luar",
          plannedAmount: "1000000.00",
        },
        {
          id: "bi-3",
          categoryId: "cat-groceries",
          categoryName: "Groceries",
          plannedAmount: "4000000.00",
        },
      ]),
      budgetExpenses: [
        makeBudgetExpense({
          transactionId: "exp-transport",
          categoryId: "cat-transport",
          categoryName: "Transportasi",
          amount: "1275000.00",
        }),
        makeBudgetExpense({
          transactionId: "exp-dining",
          categoryId: "cat-dining",
          categoryName: "Makan di Luar",
          amount: "1250000.00",
        }),
        makeBudgetExpense({
          transactionId: "exp-gifts",
          categoryId: "cat-gifts",
          categoryName: "Hadiah",
          amount: "500000.00",
        }),
        makeBudgetExpense({
          transactionId: "exp-groceries",
          categoryId: "cat-groceries",
          categoryName: "Groceries",
          amount: "2000000.00",
        }),
      ],
      wealthDataset: {
        accounts: [
          makeAccount({
            id: "acc-ef",
            type: "POCKET",
            isEmergencyFund: true,
            balance: "40000000.00", // > 6x of 5.025M -> HEALTHY EF & Liquidity
          }),
        ],
        investments: [
          makeInvestment({
            id: "inv-1",
            tickerOrName: "BBCA",
            units: "20.0000",
            unitPrice: "10000.00",
            totalAmount: "20000000.00",
          }),
        ],
        marketValues: [makeMarketValue("BBCA", "10000.00")], // 20M / 60M = 33.33% HEALTHY
        physicalAssets: [],
        loans: [],
      },
    });

    const report = computeInsightsReport(dataset);

    const overBudget = report.insights.find(
      (i) => i.code === "CATEGORY_OVER_BUDGET",
    );
    expect(overBudget).toBeDefined();
    expect(overBudget?.severity).toBe("CRITICAL");
    expect(overBudget?.metadata.categoryName).toBe("Makan di Luar");
    expect(overBudget?.metadata.utilizationPercent).toBe(125);
    expect(overBudget?.metadata.overBudgetPercent).toBe(25);
    expect(overBudget?.metadata.overBudgetAmount?.toDecimalString()).toBe(
      "250000.00",
    );
    expect(overBudget?.actionTarget.route).toBe("/budgets");

    const budgetWarn = report.insights.find(
      (i) => i.code === "CATEGORY_BUDGET_WARNING",
    );
    expect(budgetWarn).toBeDefined();
    expect(budgetWarn?.severity).toBe("WARNING");
    expect(budgetWarn?.metadata.categoryName).toBe("Transportasi");
    expect(budgetWarn?.metadata.utilizationPercent).toBe(85);
    expect(budgetWarn?.metadata.remainingAmount?.toDecimalString()).toBe(
      "225000.00",
    );

    const unbudgeted = report.insights.find(
      (i) => i.code === "UNBUDGETED_EXPENSE",
    );
    expect(unbudgeted).toBeDefined();
    expect(unbudgeted?.severity).toBe("WARNING");
    expect(unbudgeted?.metadata.categoryName).toBe("Hadiah");

    const savingsLow = report.insights.find(
      (i) => i.code === "SAVINGS_RATIO_LOW",
    );
    expect(savingsLow).toBeDefined();
    expect(savingsLow?.severity).toBe("CRITICAL");
    expect(savingsLow?.metadata.currentValue).toBe(7.5);
    expect(savingsLow?.metadata.targetValue).toBe(20);

    const dsrHigh = report.insights.find((i) => i.code === "DSR_HIGH");
    expect(dsrHigh).toBeDefined();
    expect(dsrHigh?.severity).toBe("CRITICAL");
    expect(dsrHigh?.metadata.currentValue).toBe(37.5);
    expect(dsrHigh?.metadata.targetValue).toBe(30);

    // Groceries (50%) must NOT trigger any budget insight
    expect(
      report.insights.find((i) => i.metadata.categoryId === "cat-groceries"),
    ).toBeUndefined();

    // Verify strict severity order: CRITICAL before WARNING before INFO
    const severities = report.insights.map((i) => i.severity);
    const firstWarningIdx = severities.indexOf("WARNING");
    const lastCriticalIdx = severities.lastIndexOf("CRITICAL");
    expect(lastCriticalIdx).toBeLessThan(firstWarningIdx);
    expect(report.counts.critical).toBe(3);
    expect(report.counts.warning).toBe(2);
    expect(report.counts.info).toBe(0);
  });

  it("emits a single positive INFO insight when all budgets and ratios are healthy, and empty insights on empty periods", () => {
    const emptyReport = computeInsightsReport(makeBaseDataset());
    expect(emptyReport.insights).toEqual([]);
    expect(emptyReport.counts).toEqual({
      critical: 0,
      warning: 0,
      info: 0,
      total: 0,
    });

    const healthyReport = computeInsightsReport(
      makeBaseDataset({
        trendTransactions: [
          makeTrendTx({
            id: "inc",
            periodYm: "2026-12",
            type: "INCOME",
            amount: "20000000.00",
          }),
          makeTrendTx({
            id: "exp",
            periodYm: "2026-12",
            type: "EXPENSE",
            amount: "6000000.00",
            categoryId: "cat-1",
            categoryName: "Needs",
          }),
          makeTrendTx({
            id: "sav",
            periodYm: "2026-12",
            type: "SAVING",
            amount: "6000000.00",
          }),
        ],
        budget: makeBudget([
          {
            id: "bi-1",
            categoryId: "cat-1",
            categoryName: "Needs",
            plannedAmount: "10000000.00", // 60% utilized -> OK
          },
        ]),
        budgetExpenses: [
          makeBudgetExpense({
            transactionId: "exp",
            categoryId: "cat-1",
            categoryName: "Needs",
            amount: "6000000.00",
          }),
        ],
        wealthDataset: {
          accounts: [
            makeAccount({
              id: "acc-ef",
              type: "POCKET",
              isEmergencyFund: true,
              balance: "40000000.00", // 6.67x -> HEALTHY
            }),
          ],
          investments: [
            makeInvestment({
              id: "inv-1",
              tickerOrName: "BBCA",
              units: "20.0000",
              unitPrice: "10000.00",
              totalAmount: "20000000.00",
            }),
          ],
          marketValues: [makeMarketValue("BBCA", "10000.00")], // 20M / 60M = 33.33% HEALTHY
          physicalAssets: [],
          loans: [],
        },
      }),
    );

    expect(healthyReport.insights).toHaveLength(1);
    expect(healthyReport.insights[0]?.code).toBe("FINANCIAL_HEALTH_ON_TRACK");
    expect(healthyReport.insights[0]?.severity).toBe("INFO");
    expect(healthyReport.insights[0]?.metadata.healthScore).toBe(100);
  });

  it("aggregates Family Dashboard widgets: Net Worth breakdown, Cash Flow strip, canonical 7 ratios, recent transactions, and all 3 charts", () => {
    const recentTx: RecentTransactionSnapshot = {
      id: "tx-recent-1",
      date: NOW,
      periodYm: "2026-12",
      type: "EXPENSE",
      amount: Money.fromString("250000.00"),
      note: "Pertamax & Tol",
      memberId: "mem-1",
      memberName: "Mario",
      categoryId: "cat-transport",
      categoryName: "Transportasi",
      accountSourceId: "acc-bank",
      accountSourceName: "BRI",
      accountDestId: null,
      accountDestName: null,
      accountName: "BRI",
    };

    // Assets: Liquid = 60M (Bank 40M + Invest 20M), Physical = 40M => Total Assets 100M (60% liquid / 40% physical)
    // Debt: 10M => Net Worth = 90M
    // Period 2026-12 flow: Income 20M, Regular Expense 10M (Transport 6M, Food 4M), RAB Expense 2M (isolated from regular charts/cashflow)
    // Total period flow delta = 20M - 12M = +8M; Estimated prev Net Worth = 90M - 8M = 82M; MoM change = 8/82 = 9.76%
    const dashboard = computeFamilyDashboard(
      makeBaseDataset({
        trendPeriods: ["2026-10", "2026-11", "2026-12"],
        trendTransactions: [
          makeTrendTx({
            id: "inc-oct",
            periodYm: "2026-10",
            type: "INCOME",
            amount: "18000000.00",
          }),
          makeTrendTx({
            id: "exp-oct",
            periodYm: "2026-10",
            type: "EXPENSE",
            amount: "9000000.00",
          }),
          makeTrendTx({
            id: "inc-nov",
            periodYm: "2026-11",
            type: "INCOME",
            amount: "19000000.00",
          }),
          makeTrendTx({
            id: "exp-nov",
            periodYm: "2026-11",
            type: "EXPENSE",
            amount: "11000000.00",
          }),
          makeTrendTx({
            id: "inc-dec",
            periodYm: "2026-12",
            type: "INCOME",
            amount: "20000000.00",
          }),
          makeTrendTx({
            id: "exp-dec-1",
            periodYm: "2026-12",
            type: "EXPENSE",
            amount: "6000000.00",
            categoryId: "cat-transport",
            categoryName: "Transportasi",
          }),
          makeTrendTx({
            id: "exp-dec-2",
            periodYm: "2026-12",
            type: "EXPENSE",
            amount: "4000000.00",
            categoryId: "cat-food",
            categoryName: "Food",
          }),
          makeTrendTx({
            id: "exp-dec-rab",
            periodYm: "2026-12",
            type: "EXPENSE",
            amount: "2000000.00",
            categoryId: "cat-food",
            categoryName: "Food",
            eventBudgetId: "rab-1",
          }),
          makeTrendTx({
            id: "sav-dec",
            periodYm: "2026-12",
            type: "SAVING",
            amount: "5000000.00",
          }),
        ],
        budget: makeBudget([
          {
            id: "bi-1",
            categoryId: "cat-transport",
            categoryName: "Transportasi",
            plannedAmount: "5000000.00",
          },
          {
            id: "bi-2",
            categoryId: "cat-food",
            categoryName: "Food",
            plannedAmount: "5000000.00",
          },
        ]),
        budgetExpenses: [
          makeBudgetExpense({
            transactionId: "exp-dec-1",
            categoryId: "cat-transport",
            categoryName: "Transportasi",
            amount: "6000000.00",
          }),
          makeBudgetExpense({
            transactionId: "exp-dec-2",
            categoryId: "cat-food",
            categoryName: "Food",
            amount: "4000000.00",
          }),
        ],
        wealthDataset: {
          accounts: [
            makeAccount({
              id: "acc-bank",
              isEmergencyFund: true,
              balance: "40000000.00",
            }),
          ],
          investments: [
            makeInvestment({
              id: "inv-1",
              tickerOrName: "BBCA",
              units: "20.0000",
              unitPrice: "10000.00",
              totalAmount: "20000000.00",
            }),
          ],
          marketValues: [makeMarketValue("BBCA", "10000.00")],
          physicalAssets: [makePhysicalAsset("pa-1", "40000000.00")],
          loans: [
            {
              id: "loan-1",
              type: "BANK_LOAN",
              remainingPrincipal: Money.fromString("10000000.00"),
              status: "ACTIVE",
            },
          ],
        },
        recentTransactions: [recentTx],
        unreadNotificationsCount: 3,
      }),
      { topInsightsLimit: 2 },
    );

    // Net Worth summary & Liquid vs Physical shares
    expect(dashboard.netWorth.totalNetWorth.toDecimalString()).toBe(
      "90000000.00",
    );
    expect(dashboard.netWorth.liquidAssets.amount.toDecimalString()).toBe(
      "60000000.00",
    );
    expect(dashboard.netWorth.liquidAssets.sharePercent).toBe(60);
    expect(dashboard.netWorth.physicalAssets.amount.toDecimalString()).toBe(
      "40000000.00",
    );
    expect(dashboard.netWorth.physicalAssets.sharePercent).toBe(40);
    expect(dashboard.netWorth.monthOverMonthChangeAmount.toDecimalString()).toBe(
      "8000000.00",
    );
    expect(dashboard.netWorth.monthOverMonthChangePercent).toBe(9.76);
    expect(dashboard.netWorth.changeBasis).toBe("FLOW_ESTIMATED");

    // Monthly Cash Flow strip (RAB isolated)
    expect(dashboard.cashFlow.totalIncome.toDecimalString()).toBe("20000000.00");
    expect(dashboard.cashFlow.totalExpenses.toDecimalString()).toBe(
      "10000000.00",
    );
    expect(dashboard.cashFlow.remainingSpendableBalance.toDecimalString()).toBe(
      "10000000.00",
    );

    // Canonical 7 ratios summary
    expect(dashboard.ratiosSummary.items.map((r) => r.key)).toEqual([
      "savings_ratio",
      "debt_service_ratio",
      "expense_ratio",
      "emergency_fund_ratio",
      "investment_ratio",
      "cash_flow_ratio",
      "liquidity_ratio",
    ]);

    // Top insights capped by topInsightsLimit
    expect(dashboard.topInsights.length).toBeLessThanOrEqual(2);
    expect(dashboard.topInsights[0]?.code).toBe("CATEGORY_OVER_BUDGET");
    expect(dashboard.unreadNotificationsCount).toBe(3);
    expect(dashboard.recentTransactions).toHaveLength(1);

    // Chart 1: Budget vs Actual
    expect(dashboard.charts.budgetVsActual.totalPlanned.toDecimalString()).toBe(
      "10000000.00",
    );
    expect(dashboard.charts.budgetVsActual.totalActual.toDecimalString()).toBe(
      "10000000.00",
    );
    expect(dashboard.charts.budgetVsActual.utilizationPercent).toBe(100);
    expect(dashboard.charts.budgetVsActual.items).toHaveLength(2);

    // Chart 2: Income vs Expense 3-month trend (chronological)
    expect(dashboard.charts.incomeVsExpenseTrend.map((p) => p.periodYm)).toEqual(
      ["2026-10", "2026-11", "2026-12"],
    );
    expect(
      dashboard.charts.incomeVsExpenseTrend[0]?.netCashFlow.toDecimalString(),
    ).toBe("9000000.00");
    expect(
      dashboard.charts.incomeVsExpenseTrend[2]?.totalExpenses.toDecimalString(),
    ).toBe("10000000.00");

    // Chart 3: Expense Distribution by Category (RAB excluded!)
    expect(
      dashboard.charts.expenseDistributionByCategory.totalExpenses.toDecimalString(),
    ).toBe("10000000.00");
    expect(dashboard.charts.expenseDistributionByCategory.items).toHaveLength(2);
    expect(dashboard.charts.expenseDistributionByCategory.items[0]?.sharePercent).toBe(
      60,
    );
    expect(dashboard.charts.expenseDistributionByCategory.items[1]?.sharePercent).toBe(
      40,
    );
  });
});
