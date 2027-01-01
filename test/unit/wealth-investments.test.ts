import { describe, expect, it, vi } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import {
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
} from "@/modules/ledger/domain/transaction.rules";
import { CreateAssetMarketValueUseCase } from "@/modules/wealth/application/asset-market-value.usecases";
import {
  DeleteInvestmentUseCase,
  RecordInvestmentUseCase,
} from "@/modules/wealth/application/investment.usecases";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type {
  InvestmentRepository,
  InvestmentUnitOfWork,
} from "@/modules/wealth/domain/investment.repository";
import {
  assertSafeToDeleteInvestment,
  assertSufficientUnitsForSell,
  computeInvestmentPortfolio,
  computeInvestmentTrade,
  formatScaledUnits,
  parseScaledUnits,
} from "@/modules/wealth/domain/investment.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeAccount(overrides?: Partial<AccountEntity>): AccountEntity {
  const now = new Date("2026-03-01T00:00:00.000Z");
  return {
    id: "acc_rdn",
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: "BCA RDN",
    type: "BANK",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.fromString("50000000.00"),
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeInvestmentRecord(
  overrides: Partial<InvestmentWithTransactionEntity> & {
    id: string;
    instrumentType: InvestmentWithTransactionEntity["instrumentType"];
    tickerOrName: string;
    action: InvestmentWithTransactionEntity["action"];
    units: string;
    unitPrice: Money;
    fee: Money;
    totalAmount: Money;
    transactionDate: Date;
  },
): InvestmentWithTransactionEntity {
  const now = overrides.transactionDate;
  return {
    householdId: "hh_a",
    transactionId: `tx_${overrides.id}`,
    financialTargetId: null,
    createdAt: now,
    updatedAt: now,
    periodYm: "2026-03",
    memberId: "owner_a",
    accountSourceId: overrides.action === "BUY" ? "acc_rdn" : null,
    accountDestId: overrides.action === "SELL" ? "acc_rdn" : null,
    note: null,
    ...overrides,
  };
}

function createMockInvestmentRepo(
  uowOverrides?: Partial<InvestmentUnitOfWork>,
  repoOverrides?: Partial<InvestmentRepository>,
): { repo: InvestmentRepository; uow: InvestmentUnitOfWork } {
  const uow: InvestmentUnitOfWork = {
    findAccountById: vi.fn().mockResolvedValue(null),
    applyAccountBalanceDeltas: vi.fn().mockResolvedValue(undefined),
    memberExistsInHousehold: vi.fn().mockResolvedValue(true),
    financialTargetExistsInHousehold: vi.fn().mockResolvedValue(true),
    requireActiveFinancialTarget: vi.fn().mockResolvedValue(undefined),
    applyFinancialTargetDeltas: vi.fn().mockResolvedValue(undefined),
    listInstrumentInvestments: vi.fn().mockResolvedValue([]),
    findInvestmentById: vi.fn().mockResolvedValue(null),
    createInvestmentWithTransaction: vi.fn(),
    deleteTransactionCascade: vi.fn().mockResolvedValue(true),
    ...uowOverrides,
  };

  const repo: InvestmentRepository = {
    list: vi.fn().mockResolvedValue([]),
    findById: vi.fn().mockResolvedValue(null),
    listMarketValues: vi.fn().mockResolvedValue([]),
    findMarketValueById: vi.fn().mockResolvedValue(null),
    findMarketValueByInstrument: vi.fn().mockResolvedValue(null),
    createMarketValue: vi.fn(),
    upsertMarketValue: vi.fn(),
    updateMarketValue: vi.fn(),
    deleteMarketValue: vi.fn().mockResolvedValue(true),
    runInTransaction: vi.fn(async (work) => work(uow)),
    ...repoOverrides,
  };

  return { repo, uow };
}

describe("Wealth & Investment domain math (unit)", () => {
  it("computes exact Indonesian Stock lot formula (lots * 100 * price +/- fee) and non-stock fractional units", () => {
    // STOCK BUY: 10 lots * 100 shares * Rp 9,500 + Rp 14,250 fee = Rp 9,514,250.00
    const stockBuy = computeInvestmentTrade({
      instrumentType: "STOCK",
      tickerOrName: "bbca",
      action: "BUY",
      units: 10,
      unitPrice: Money.fromString("9500.00"),
      fee: Money.fromString("14250.00"),
      accountSourceId: "acc_rdn",
      accountDestId: null,
    });
    expect(stockBuy.tickerOrName).toBe("BBCA");
    expect(stockBuy.formattedUnits).toBe("10.0000");
    expect(stockBuy.grossAmount.toDecimalString()).toBe("9500000.00");
    expect(stockBuy.totalAmount.toDecimalString()).toBe("9514250.00");

    // STOCK SELL: 5 lots * 100 shares * Rp 10,500 - Rp 13,125 fee = Rp 5,236,875.00
    const stockSell = computeInvestmentTrade({
      instrumentType: "STOCK",
      tickerOrName: "BBCA",
      action: "SELL",
      units: "5",
      unitPrice: Money.fromString("10500.00"),
      fee: Money.fromString("13125.00"),
      accountSourceId: null,
      accountDestId: "acc_rdn",
    });
    expect(stockSell.grossAmount.toDecimalString()).toBe("5250000.00");
    expect(stockSell.totalAmount.toDecimalString()).toBe("5236875.00");

    // GOLD_DIGITAL BUY with 4-decimal fractional grams: 2.3575g * 1,400,000 = 3,300,500.00
    const goldBuy = computeInvestmentTrade({
      instrumentType: "GOLD_DIGITAL",
      tickerOrName: "Antam Digital",
      action: "BUY",
      units: "2.3575",
      unitPrice: Money.fromString("1400000.00"),
      fee: Money.zero(),
      accountSourceId: "acc_rdn",
      accountDestId: null,
    });
    expect(goldBuy.formattedUnits).toBe("2.3575");
    expect(goldBuy.grossAmount.toDecimalString()).toBe("3300500.00");
    expect(goldBuy.totalAmount.toDecimalString()).toBe("3300500.00");

    // Rejects fractional lots for Indonesian STOCK
    expect(() =>
      computeInvestmentTrade({
        instrumentType: "STOCK",
        tickerOrName: "TLKM",
        action: "BUY",
        units: "1.5",
        unitPrice: Money.fromString("3500.00"),
        fee: Money.zero(),
        accountSourceId: "acc_rdn",
        accountDestId: null,
      }),
    ).toThrow(ValidationError);

    // Rejects SELL where fee >= grossAmount
    expect(() =>
      computeInvestmentTrade({
        instrumentType: "REKSADANA",
        tickerOrName: "Sucorinvest MMF",
        action: "SELL",
        units: "10",
        unitPrice: Money.fromString("1500.00"),
        fee: Money.fromString("15000.00"),
        accountSourceId: null,
        accountDestId: "acc_rdn",
      }),
    ).toThrow(ValidationError);
  });

  it("computes portfolio Weighted Average Cost, current value, unrealized & realized gain/loss", () => {
    const t1 = new Date("2026-01-10T00:00:00.000Z");
    const t2 = new Date("2026-02-10T00:00:00.000Z");
    const t3 = new Date("2026-03-10T00:00:00.000Z");

    const investments: InvestmentWithTransactionEntity[] = [
      // Buy 10 lots BBCA @ 9,500 + 10,000 fee = 9,510,000
      makeInvestmentRecord({
        id: "inv_1",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        action: "BUY",
        units: "10.0000",
        unitPrice: Money.fromString("9500.00"),
        fee: Money.fromString("10000.00"),
        totalAmount: Money.fromString("9510000.00"),
        transactionDate: t1,
      }),
      // Buy 10 lots BBCA @ 10,490 + 0 fee = 10,490,000 -> total 20 lots, costBasis = 20,000,000 (avg 10,000/share)
      makeInvestmentRecord({
        id: "inv_2",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        action: "BUY",
        units: "10.0000",
        unitPrice: Money.fromString("10490.00"),
        fee: Money.zero(),
        totalAmount: Money.fromString("10490000.00"),
        transactionDate: t2,
      }),
      // Sell 5 lots BBCA @ 11,000 - 10,000 fee = 5,490,000 -> soldCostBasis = 5,000,000 -> realized = +490,000
      // Remaining: 15 lots, costBasis = 15,000,000
      makeInvestmentRecord({
        id: "inv_3",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        action: "SELL",
        units: "5.0000",
        unitPrice: Money.fromString("11000.00"),
        fee: Money.fromString("10000.00"),
        totalAmount: Money.fromString("5490000.00"),
        transactionDate: t3,
      }),
      // Buy 2.5 grams GOLD_DIGITAL @ 1,400,000 = 3,500,000
      makeInvestmentRecord({
        id: "inv_4",
        instrumentType: "GOLD_DIGITAL",
        tickerOrName: "Pegadaian Gold",
        action: "BUY",
        units: "2.5000",
        unitPrice: Money.fromString("1400000.00"),
        fee: Money.zero(),
        totalAmount: Money.fromString("3500000.00"),
        transactionDate: t2,
      }),
    ];

    const marketValues: AssetMarketValueEntity[] = [
      {
        id: "mv_1",
        householdId: "hh_a",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        currentPrice: Money.fromString("11200.00"),
        updatedAt: t3,
      },
      {
        id: "mv_2",
        householdId: "hh_a",
        instrumentType: "GOLD_DIGITAL",
        tickerOrName: "Pegadaian Gold",
        currentPrice: Money.fromString("1500000.00"),
        updatedAt: t3,
      },
    ];

    const portfolio = computeInvestmentPortfolio(investments, marketValues);
    expect(portfolio.holdings).toHaveLength(2);

    const goldHolding = portfolio.holdings.find(
      (h) => h.instrumentType === "GOLD_DIGITAL",
    )!;
    // 2.5g * 1,500,000 = 3,750,000 vs 3,500,000 -> +250,000 (+7.14%)
    expect(goldHolding.heldUnits).toBe("2.5000");
    expect(goldHolding.currentValue.toDecimalString()).toBe("3750000.00");
    expect(goldHolding.costBasis.toDecimalString()).toBe("3500000.00");
    expect(goldHolding.unrealizedGainLoss.toDecimalString()).toBe("250000.00");
    expect(goldHolding.unrealizedGainLossPercent).toBe(7.14);

    const bbcaHolding = portfolio.holdings.find(
      (h) => h.tickerOrName === "BBCA",
    )!;
    // 15 lots * 100 * 11,200 = 16,800,000 vs 15,000,000 -> +1,800,000 (+12.00%)
    expect(bbcaHolding.heldUnits).toBe("15.0000");
    expect(bbcaHolding.effectiveUnits).toBe("1500.0000");
    expect(bbcaHolding.averageBuyPrice.toDecimalString()).toBe("10000.00");
    expect(bbcaHolding.costBasis.toDecimalString()).toBe("15000000.00");
    expect(bbcaHolding.currentValue.toDecimalString()).toBe("16800000.00");
    expect(bbcaHolding.unrealizedGainLoss.toDecimalString()).toBe("1800000.00");
    expect(bbcaHolding.unrealizedGainLossPercent).toBe(12);
    expect(bbcaHolding.realizedGainLoss.toDecimalString()).toBe("490000.00");

    // Totals: costBasis 18.5M, currentValue 20.55M, unrealized +2.05M (+11.08%), realized +490k
    expect(portfolio.totals.totalCostBasis.toDecimalString()).toBe(
      "18500000.00",
    );
    expect(portfolio.totals.totalCurrentValue.toDecimalString()).toBe(
      "20550000.00",
    );
    expect(portfolio.totals.totalUnrealizedGainLoss.toDecimalString()).toBe(
      "2050000.00",
    );
    expect(portfolio.totals.totalUnrealizedGainLossPercent).toBe(11.08);
    expect(portfolio.totals.totalRealizedGainLoss.toDecimalString()).toBe(
      "490000.00",
    );
  });

  it("enforces overselling and underflow-delete guards and computes invertible INVEST balance deltas", () => {
    expect(formatScaledUnits(parseScaledUnits("12.3456"))).toBe("12.3456");

    expect(() =>
      assertSufficientUnitsForSell(
        parseScaledUnits("5"),
        parseScaledUnits("6"),
      ),
    ).toThrow(ValidationError);

    expect(() =>
      assertSafeToDeleteInvestment(parseScaledUnits("4"), {
        action: "BUY",
        units: "5.0000",
      }),
    ).toThrow(ConflictError);

    // INVEST BUY decreases source; invert restores source
    const buyDeltas = computeTransactionBalanceDeltas({
      type: "INVEST",
      amount: Money.fromString("9514250.00"),
      accountSourceId: "acc_rdn",
      accountDestId: null,
    });
    expect(buyDeltas).toEqual([
      { accountId: "acc_rdn", delta: Money.fromString("-9514250.00") },
    ]);
    expect(invertBalanceDeltas(buyDeltas)).toEqual([
      { accountId: "acc_rdn", delta: Money.fromString("9514250.00") },
    ]);

    // INVEST SELL increases dest; invert deducts dest
    const sellDeltas = computeTransactionBalanceDeltas({
      type: "INVEST",
      amount: Money.fromString("5236875.00"),
      accountSourceId: null,
      accountDestId: "acc_rdn",
    });
    expect(sellDeltas).toEqual([
      { accountId: "acc_rdn", delta: Money.fromString("5236875.00") },
    ]);
    expect(invertBalanceDeltas(sellDeltas)).toEqual([
      { accountId: "acc_rdn", delta: Money.fromString("-5236875.00") },
    ]);
  });
});

describe("Wealth Use Cases (unit)", () => {
  it("enforces wealth menu RBAC, duplicate market value conflict, and atomic rollback on delete", async () => {
    const { repo } = createMockInvestmentRepo(
      {},
      {
        findMarketValueByInstrument: vi.fn().mockResolvedValue({
          id: "mv_1",
          householdId: "hh_a",
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          currentPrice: Money.fromString("10000.00"),
          updatedAt: new Date(),
        }),
      },
    );

    const noWealthCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
    });

    await expect(
      new RecordInvestmentUseCase(repo).execute(noWealthCtx, {
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        action: "BUY",
        units: "1",
        unitPrice: Money.fromString("10000.00"),
        fee: Money.zero(),
        accountSourceId: "acc_rdn",
        accountDestId: null,
        financialTargetId: null,
        date: new Date("2026-03-01T00:00:00.000Z"),
        note: null,
      }),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      new CreateAssetMarketValueUseCase(repo).execute(makeContext(), {
        instrumentType: "STOCK",
        tickerOrName: "bbca",
        currentPrice: Money.fromString("10500.00"),
      }),
    ).rejects.toThrow(ConflictError);

    // DeleteInvestmentUseCase rolls back wallet balance atomically
    const existingBuy = makeInvestmentRecord({
      id: "inv_buy_1",
      instrumentType: "STOCK",
      tickerOrName: "BBCA",
      action: "BUY",
      units: "5.0000",
      unitPrice: Money.fromString("10000.00"),
      fee: Money.fromString("5000.00"),
      totalAmount: Money.fromString("5005000.00"),
      transactionDate: new Date("2026-03-01T00:00:00.000Z"),
    });

    const delMock = createMockInvestmentRepo({
      findAccountById: vi.fn().mockResolvedValue(makeAccount()),
      findInvestmentById: vi.fn().mockResolvedValue(existingBuy),
      listInstrumentInvestments: vi.fn().mockResolvedValue([existingBuy]),
      deleteTransactionCascade: vi.fn().mockResolvedValue(true),
    });

    const delResult = await new DeleteInvestmentUseCase(delMock.repo).execute(
      makeContext(),
      "inv_buy_1",
    );
    expect(delResult.deleted).toBe(true);
    expect(delResult.reversedDeltas).toEqual([
      { accountId: "acc_rdn", delta: "5005000.00" },
    ]);
    expect(delMock.uow.applyAccountBalanceDeltas).toHaveBeenCalledWith("hh_a", [
      { accountId: "acc_rdn", delta: Money.fromString("5005000.00") },
    ]);
  });
});
