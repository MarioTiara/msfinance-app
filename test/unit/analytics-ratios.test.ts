import { describe, expect, it } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  FinancialHealthRatiosDataset,
  RatioTransactionSnapshot,
} from "@/modules/analytics/domain/ratios.entity";
import {
  computeFinancialHealthRatios,
  getPreviousPeriodYm,
} from "@/modules/analytics/domain/ratios.rules";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type { PhysicalAssetEntity } from "@/modules/wealth/domain/physical-asset.entity";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

const NOW = new Date("2026-12-15T00:00:00.000Z");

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
  instrumentType: AssetMarketValueEntity["instrumentType"] = "STOCK",
): AssetMarketValueEntity {
  return {
    id: `mv-${tickerOrName}`,
    householdId: "hh-1",
    instrumentType,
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

function makeTx(
  overrides: Partial<Omit<RatioTransactionSnapshot, "amount">> & {
    id: string;
    type: RatioTransactionSnapshot["type"];
    amount: string;
  },
): RatioTransactionSnapshot {
  const { id, type, amount, ...rest } = overrides;
  return {
    id,
    periodYm: "2026-12",
    type,
    amount: Money.fromString(amount),
    categoryId: null,
    categoryName: null,
    eventBudgetId: null,
    accountSourceId: null,
    investmentAction: null,
    ...rest,
  };
}

function makeEmptyDataset(
  overrides?: Partial<FinancialHealthRatiosDataset>,
): FinancialHealthRatiosDataset {
  return {
    household: {
      id: "hh-1",
      name: "Keluarga Mario & Sintia",
      baseCurrency: "IDR",
    },
    periodYm: "2026-12",
    previousPeriodYm: "2026-11",
    currentTransactions: [],
    previousTransactions: [],
    wealthDataset: {
      accounts: [],
      investments: [],
      marketValues: [],
      physicalAssets: [],
      loans: [],
    },
    ...overrides,
  };
}

describe("Analytics 7 Financial Health Ratios Engine (unit)", () => {
  it("computes previousPeriodYm correctly including year rollover", () => {
    expect(getPreviousPeriodYm("2026-12")).toBe("2026-11");
    expect(getPreviousPeriodYm("2026-01")).toBe("2025-12");
    expect(() => getPreviousPeriodYm("2026-13")).toThrow(ValidationError);
  });

  it("computes all 7 ratios, statuses, shortfalls, urgency sorting, and MoM deltas accurately", () => {
    // Current period (2026-12):
    // Income: 25,000,000
    // Regular Expenses: 13,000,000 (Transport 8M, Food 5M) => Expense Ratio = 52% (WARNING)
    // Savings: 4,000,000 + Invest BUY: 2,000,000 = 6,000,000 => Savings Ratio = 24% (HEALTHY)
    // Invest SELL: 3,000,000 => MUST NOT inflate Savings Ratio
    // Debt Payment: 4,500,000 => DSR = 18% (HEALTHY)
    // RAB Event Expense: 5,000,000 => MUST NOT inflate regular monthly expenses
    // Transfer & Adjustment => MUST NOT inflate income or expenses
    // Cash Flow: 25,000,000 - 13,000,000 = 12,000,000 (HEALTHY)
    //
    // Wealth stocks:
    // Emergency Bank (isEmergencyFund=true): 58,500,000 => 4.5x monthly expense (WARNING vs 6x target; normalized 0.75x)
    // Regular Bank: 21,500,000 => total cash & bank = 80,000,000
    // Credit Card (excluded from liquid assets): 10,000,000
    // Archived Cash (excluded): 5,000,000
    // Investments: 20 lots BBCA @ market 13,000 = 26,000,000
    // Total Derived Liquid Assets = 80,000,000 + 26,000,000 = 106,000,000 => Liquidity = 8.15x (HEALTHY)
    // Physical Assets: 44,000,000 => Total Assets = 150,000,000
    // Investment Ratio: 26,000,000 / 150,000,000 = 17.33% (WARNING vs 20% target; shortfall = 4,000,000)
    const dataset = makeEmptyDataset({
      currentTransactions: [
        makeTx({ id: "inc-1", type: "INCOME", amount: "25000000.00" }),
        makeTx({
          id: "exp-1",
          type: "EXPENSE",
          amount: "8000000.00",
          categoryId: "cat-transport",
          categoryName: "Transportasi",
        }),
        makeTx({
          id: "exp-2",
          type: "EXPENSE",
          amount: "5000000.00",
          categoryId: "cat-food",
          categoryName: "Makan di Luar",
        }),
        makeTx({
          id: "exp-rab",
          type: "EXPENSE",
          amount: "5000000.00",
          categoryId: "cat-food",
          categoryName: "Makan di Luar",
          eventBudgetId: "rab-1",
        }),
        makeTx({ id: "sav-1", type: "SAVING", amount: "4000000.00" }),
        makeTx({
          id: "inv-buy",
          type: "INVEST",
          amount: "2000000.00",
          accountSourceId: "acc-bank",
          investmentAction: "BUY",
        }),
        makeTx({
          id: "inv-sell",
          type: "INVEST",
          amount: "3000000.00",
          investmentAction: "SELL",
        }),
        makeTx({ id: "debt-1", type: "DEBT_PAYMENT", amount: "4500000.00" }),
        makeTx({ id: "trf-1", type: "TRANSFER", amount: "10000000.00" }),
        makeTx({ id: "adj-1", type: "ADJUSTMENT", amount: "500000.00" }),
      ],
      previousTransactions: [
        makeTx({
          id: "prev-inc",
          periodYm: "2026-11",
          type: "INCOME",
          amount: "25000000.00",
        }),
        makeTx({
          id: "prev-exp",
          periodYm: "2026-11",
          type: "EXPENSE",
          amount: "15000000.00",
        }),
        makeTx({
          id: "prev-sav",
          periodYm: "2026-11",
          type: "SAVING",
          amount: "5000000.00",
        }),
        makeTx({
          id: "prev-debt",
          periodYm: "2026-11",
          type: "DEBT_PAYMENT",
          amount: "5000000.00",
        }),
      ],
      wealthDataset: {
        accounts: [
          makeAccount({
            id: "acc-ef",
            type: "POCKET",
            isEmergencyFund: true,
            balance: "58500000.00",
          }),
          makeAccount({
            id: "acc-bank",
            type: "BANK",
            balance: "21500000.00",
          }),
          makeAccount({
            id: "acc-cc",
            type: "CREDIT_CARD",
            balance: "10000000.00",
          }),
          makeAccount({
            id: "acc-archived",
            type: "CASH",
            balance: "5000000.00",
            isActive: false,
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
        marketValues: [makeMarketValue("BBCA", "13000.00")],
        physicalAssets: [makePhysicalAsset("pa-1", "44000000.00")],
        loans: [
          {
            id: "loan-1",
            type: "BANK_LOAN",
            remainingPrincipal: Money.fromString("20000000.00"),
            status: "ACTIVE",
          },
        ],
      },
    });

    const result = computeFinancialHealthRatios(dataset);

    expect(result.householdId).toBe("hh-1");
    expect(result.householdName).toBe("Keluarga Mario & Sintia");
    expect(result.periodYm).toBe("2026-12");
    expect(result.previousPeriodYm).toBe("2026-11");

    // 1. Savings Ratio: 6M / 25M = 24% (prev 20%, delta +4 favorable)
    expect(result.byKey.savings_ratio.value).toBe(24);
    expect(result.byKey.savings_ratio.status).toBe("HEALTHY");
    expect(result.byKey.savings_ratio.previousValue).toBe(20);
    expect(result.byKey.savings_ratio.delta).toBe(4);
    expect(result.byKey.savings_ratio.isDeltaFavorable).toBe(true);
    expect(result.byKey.savings_ratio.components.shortfallAmount?.toDecimalString()).toBe("0.00");

    // 2. Debt Service Ratio: 4.5M / 25M = 18% (prev 20%, delta -2 favorable)
    expect(result.byKey.debt_service_ratio.value).toBe(18);
    expect(result.byKey.debt_service_ratio.status).toBe("HEALTHY");
    expect(result.byKey.debt_service_ratio.delta).toBe(-2);
    expect(result.byKey.debt_service_ratio.isDeltaFavorable).toBe(true);

    // 3. Expense Ratio: 13M / 25M = 52% (WARNING; prev 60%, delta -8 favorable)
    expect(result.byKey.expense_ratio.value).toBe(52);
    expect(result.byKey.expense_ratio.status).toBe("WARNING");
    expect(result.byKey.expense_ratio.delta).toBe(-8);
    expect(result.byKey.expense_ratio.isDeltaFavorable).toBe(true);
    expect(result.byKey.expense_ratio.components.topExpenseCategories).toHaveLength(2);
    expect(result.byKey.expense_ratio.components.topExpenseCategories?.[0]?.categoryName).toBe(
      "Transportasi",
    );
    expect(result.byKey.expense_ratio.components.topExpenseCategories?.[0]?.sharePercent).toBe(
      61.54,
    );

    // 4. Emergency Fund Ratio: 58.5M / (6 * 13M = 78M) = 0.75x (monthsCovered = 4.5x, WARNING)
    expect(result.byKey.emergency_fund_ratio.value).toBe(0.75);
    expect(result.byKey.emergency_fund_ratio.status).toBe("WARNING");
    expect(result.byKey.emergency_fund_ratio.components.monthsCovered).toBe(4.5);
    expect(result.byKey.emergency_fund_ratio.components.shortfallMonths).toBe(1.5);
    expect(
      result.byKey.emergency_fund_ratio.components.shortfallAmount?.toDecimalString(),
    ).toBe("19500000.00");
    // Prev month expenses = 15M -> prev monthsCovered = 58.5M / 15M = 3.9x -> deltaMonthsCovered = +0.6x
    expect(result.byKey.emergency_fund_ratio.components.previousMonthsCovered).toBe(3.9);
    expect(result.byKey.emergency_fund_ratio.components.deltaMonthsCovered).toBe(0.6);
    expect(result.byKey.emergency_fund_ratio.isDeltaFavorable).toBe(true);

    // 5. Investment Ratio: 26M / 150M = 17.33% (WARNING; target 20% = 30M; shortfall = 4M)
    expect(result.byKey.investment_ratio.value).toBe(17.33);
    expect(result.byKey.investment_ratio.status).toBe("WARNING");
    expect(
      result.byKey.investment_ratio.components.shortfallAmount?.toDecimalString(),
    ).toBe("4000000.00");

    // 6. Cash Flow Ratio: 25M - 13M = 12M (prev 10M, delta +2M / +20% favorable)
    expect(result.byKey.cash_flow_ratio.value).toBe(12000000);
    expect(result.byKey.cash_flow_ratio.amount?.toDecimalString()).toBe("12000000.00");
    expect(result.byKey.cash_flow_ratio.status).toBe("HEALTHY");
    expect(result.byKey.cash_flow_ratio.deltaAmount?.toDecimalString()).toBe("2000000.00");
    expect(result.byKey.cash_flow_ratio.deltaPercent).toBe(20);
    expect(result.byKey.cash_flow_ratio.isDeltaFavorable).toBe(true);
    expect(
      result.byKey.cash_flow_ratio.components.netCashFlowAfterDebt?.toDecimalString(),
    ).toBe("7500000.00");

    // 7. Liquidity Ratio: 106M / 13M = 8.15x (HEALTHY; prev 106M / 15M = 7.07x, delta +1.08 favorable)
    expect(result.byKey.liquidity_ratio.value).toBe(8.15);
    expect(result.byKey.liquidity_ratio.status).toBe("HEALTHY");
    expect(result.byKey.liquidity_ratio.delta).toBe(1.08);
    expect(result.byKey.liquidity_ratio.isDeltaFavorable).toBe(true);

    // Status counts & urgency ordering: WARNING (3) before HEALTHY (4)
    expect(result.statusCounts).toEqual({
      critical: 0,
      warning: 3,
      healthy: 4,
      noData: 0,
    });
    expect(result.ratios.map((r) => r.status)).toEqual([
      "WARNING",
      "WARNING",
      "WARNING",
      "HEALTHY",
      "HEALTHY",
      "HEALTHY",
      "HEALTHY",
    ]);

    // Health score improved over previous month
    expect(result.healthScore).not.toBeNull();
    expect(result.previousHealthScore).not.toBeNull();
    expect(result.healthScoreDelta).toBeGreaterThan(0);
    expect(result.overallStatus).toBe("HEALTHY");
  });

  it("handles empty month (zero income, zero expense, zero assets) cleanly without NaN or Infinity", () => {
    const result = computeFinancialHealthRatios(makeEmptyDataset());

    expect(result.healthScore).toBeNull();
    expect(result.previousHealthScore).toBeNull();
    expect(result.healthScoreDelta).toBeNull();
    expect(result.overallStatus).toBe("NO_DATA");
    expect(result.statusCounts).toEqual({
      critical: 0,
      warning: 0,
      healthy: 0,
      noData: 7,
    });

    for (const ratio of result.ratios) {
      expect(ratio.status).toBe("NO_DATA");
      if (ratio.value !== null) {
        expect(Number.isFinite(ratio.value)).toBe(true);
      }
    }
    expect(result.byKey.savings_ratio.edgeCase).toBe("ZERO_INCOME");
    expect(result.byKey.debt_service_ratio.edgeCase).toBe("ZERO_INCOME");
    expect(result.byKey.expense_ratio.edgeCase).toBe("ZERO_INCOME");
    expect(result.byKey.emergency_fund_ratio.edgeCase).toBe(
      "ZERO_EXPENSE_AND_ZERO_RESERVE",
    );
    expect(result.byKey.investment_ratio.edgeCase).toBe("ZERO_ASSETS");
    expect(result.byKey.cash_flow_ratio.edgeCase).toBe("NO_ACTIVITY");
    expect(result.byKey.liquidity_ratio.edgeCase).toBe(
      "ZERO_EXPENSE_AND_ZERO_RESERVE",
    );
  });

  it("handles zero-income with active expenses & debt payments safely as CRITICAL", () => {
    const result = computeFinancialHealthRatios(
      makeEmptyDataset({
        currentTransactions: [
          makeTx({ id: "exp-1", type: "EXPENSE", amount: "4000000.00" }),
          makeTx({ id: "debt-1", type: "DEBT_PAYMENT", amount: "2000000.00" }),
        ],
        wealthDataset: {
          accounts: [
            makeAccount({
              id: "acc-ef",
              type: "POCKET",
              isEmergencyFund: true,
              balance: "4000000.00", // 1 month -> CRITICAL (< 3 months)
            }),
          ],
          investments: [],
          marketValues: [],
          physicalAssets: [],
          loans: [],
        },
      }),
    );

    expect(result.byKey.savings_ratio.value).toBeNull();
    expect(result.byKey.savings_ratio.status).toBe("NO_DATA");

    expect(result.byKey.expense_ratio.value).toBeNull();
    expect(result.byKey.expense_ratio.status).toBe("CRITICAL");
    expect(result.byKey.expense_ratio.edgeCase).toBe("ZERO_INCOME_WITH_OUTFLOW");

    expect(result.byKey.debt_service_ratio.value).toBeNull();
    expect(result.byKey.debt_service_ratio.status).toBe("CRITICAL");
    expect(result.byKey.debt_service_ratio.edgeCase).toBe(
      "ZERO_INCOME_WITH_OUTFLOW",
    );

    expect(result.byKey.cash_flow_ratio.amount?.toDecimalString()).toBe(
      "-4000000.00",
    );
    expect(result.byKey.cash_flow_ratio.status).toBe("CRITICAL");

    expect(result.byKey.emergency_fund_ratio.components.monthsCovered).toBe(1);
    expect(result.byKey.emergency_fund_ratio.status).toBe("CRITICAL");

    expect(result.byKey.liquidity_ratio.value).toBe(1);
    expect(result.byKey.liquidity_ratio.status).toBe("CRITICAL");

    // Critical ratios must appear first in urgency order
    expect(result.ratios[0]?.status).toBe("CRITICAL");
    expect(result.overallStatus).toBe("CRITICAL");
  });

  it("handles zero-expense month with positive reserves as HEALTHY without division by zero", () => {
    const result = computeFinancialHealthRatios(
      makeEmptyDataset({
        currentTransactions: [
          makeTx({ id: "inc-1", type: "INCOME", amount: "10000000.00" }),
          makeTx({ id: "sav-1", type: "SAVING", amount: "3000000.00" }),
        ],
        wealthDataset: {
          accounts: [
            makeAccount({
              id: "acc-ef",
              type: "POCKET",
              isEmergencyFund: true,
              balance: "50000000.00",
            }),
          ],
          investments: [],
          marketValues: [],
          physicalAssets: [],
          loans: [],
        },
      }),
    );

    expect(result.byKey.emergency_fund_ratio.value).toBeNull();
    expect(result.byKey.emergency_fund_ratio.status).toBe("HEALTHY");
    expect(result.byKey.emergency_fund_ratio.edgeCase).toBe(
      "ZERO_EXPENSE_WITH_RESERVE",
    );

    expect(result.byKey.liquidity_ratio.value).toBeNull();
    expect(result.byKey.liquidity_ratio.status).toBe("HEALTHY");
    expect(result.byKey.liquidity_ratio.edgeCase).toBe(
      "ZERO_EXPENSE_WITH_RESERVE",
    );

    expect(result.byKey.expense_ratio.value).toBe(0);
    expect(result.byKey.expense_ratio.status).toBe("HEALTHY");
    expect(result.byKey.savings_ratio.value).toBe(30);
    expect(result.byKey.savings_ratio.status).toBe("HEALTHY");
    expect(result.byKey.cash_flow_ratio.amount?.toDecimalString()).toBe(
      "10000000.00",
    );
    expect(result.byKey.cash_flow_ratio.status).toBe("HEALTHY");
  });

  it("evaluates exact boundary thresholds across all 7 ratios and supports custom emergencyFundTargetMonths", () => {
    // Income = 10,000,000
    // Savings = 2,000,000 -> exactly 20% (PRD: > 20% => WARNING on exact 20%)
    // DSR = 3,000,000 -> exactly 30% (PRD: < 30% => WARNING on exact 30%)
    // Expense = 5,000,000 -> exactly 50% (PRD: <= 50% => HEALTHY on exact 50%)
    // Emergency Fund = 15,000,000 -> 3.0x monthly expense => HEALTHY when targetMonths=3 (value=1.0)
    // Cash Flow = 5,000,000 -> HEALTHY
    const result = computeFinancialHealthRatios(
      makeEmptyDataset({
        currentTransactions: [
          makeTx({ id: "inc", type: "INCOME", amount: "10000000.00" }),
          makeTx({ id: "exp", type: "EXPENSE", amount: "5000000.00" }),
          makeTx({ id: "sav", type: "SAVING", amount: "2000000.00" }),
          makeTx({ id: "debt", type: "DEBT_PAYMENT", amount: "3000000.00" }),
        ],
        wealthDataset: {
          accounts: [
            makeAccount({
              id: "acc-ef",
              type: "POCKET",
              isEmergencyFund: true,
              balance: "15000000.00",
            }),
          ],
          investments: [],
          marketValues: [],
          physicalAssets: [],
          loans: [],
        },
      }),
      { emergencyFundTargetMonths: 3 },
    );

    expect(result.byKey.savings_ratio.value).toBe(20);
    expect(result.byKey.savings_ratio.status).toBe("WARNING");

    expect(result.byKey.debt_service_ratio.value).toBe(30);
    expect(result.byKey.debt_service_ratio.status).toBe("WARNING");

    expect(result.byKey.expense_ratio.value).toBe(50);
    expect(result.byKey.expense_ratio.status).toBe("HEALTHY");

    expect(result.byKey.emergency_fund_ratio.value).toBe(1);
    expect(result.byKey.emergency_fund_ratio.components.monthsCovered).toBe(3);
    expect(result.byKey.emergency_fund_ratio.status).toBe("HEALTHY");

    // Liquidity: 15M / 5M = 3.0x -> WARNING (meets 3x min, below 6x ideal)
    expect(result.byKey.liquidity_ratio.value).toBe(3);
    expect(result.byKey.liquidity_ratio.status).toBe("WARNING");

    // Breakeven cash flow test (Income == Expenses)
    const breakeven = computeFinancialHealthRatios(
      makeEmptyDataset({
        currentTransactions: [
          makeTx({ id: "inc", type: "INCOME", amount: "5000000.00" }),
          makeTx({ id: "exp", type: "EXPENSE", amount: "5000000.00" }),
        ],
      }),
    );
    expect(breakeven.byKey.cash_flow_ratio.amount?.toDecimalString()).toBe("0.00");
    expect(breakeven.byKey.cash_flow_ratio.status).toBe("WARNING");

    // Invalid emergencyFundTargetMonths
    expect(() =>
      computeFinancialHealthRatios(makeEmptyDataset(), {
        emergencyFundTargetMonths: 2,
      }),
    ).toThrow(ValidationError);
  });
});
