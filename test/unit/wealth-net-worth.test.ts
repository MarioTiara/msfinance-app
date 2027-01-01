import { describe, expect, it, vi } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import { GetNetWorthSummaryUseCase } from "@/modules/wealth/application/net-worth.usecase";
import { CreatePhysicalAssetUseCase } from "@/modules/wealth/application/physical-asset.usecases";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type {
  NetWorthLoanSnapshot,
  PhysicalAssetEntity,
} from "@/modules/wealth/domain/physical-asset.entity";
import type { PhysicalAssetRepository } from "@/modules/wealth/domain/physical-asset.repository";
import {
  computeNetWorthSummary,
  computePhysicalAssetValuation,
  validatePhysicalAssetRules,
} from "@/modules/wealth/domain/physical-asset.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, ValidationError } from "@/shared/domain/errors";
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

function makeAccount(
  overrides: Partial<AccountEntity> & {
    id: string;
    type: AccountEntity["type"];
    balance: Money;
  },
): AccountEntity {
  const now = new Date("2026-03-01T00:00:00.000Z");
  return {
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: `Account ${overrides.id}`,
    isShared: true,
    isEmergencyFund: false,
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makePhysicalAsset(
  overrides: Partial<PhysicalAssetEntity> & {
    id: string;
    assetType: PhysicalAssetEntity["assetType"];
    acquisitionValue: Money;
    currentValue: Money;
  },
): PhysicalAssetEntity {
  const now = new Date("2026-03-01T00:00:00.000Z");
  return {
    householdId: "hh_a",
    name: `Asset ${overrides.id}`,
    detail: null,
    annualDepreciationRate: null,
    annualAppreciationRate: null,
    annualTaxAmount: null,
    financialTargetId: null,
    acquiredAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Physical Assets & Net Worth domain rules (unit)", () => {
  it("validates physical asset valuation rates and rejects conflicting depreciation & appreciation", () => {
    const valid = validatePhysicalAssetRules({
      acquisitionValue: Money.fromString("250000000.00"),
      currentValue: Money.fromString("200000000.00"),
      annualDepreciationRate: "10",
      annualAppreciationRate: null,
      annualTaxAmount: Money.fromString("3500000.00"),
    });
    expect(valid.annualDepreciationRate).toBe("10.00");
    expect(valid.annualAppreciationRate).toBeNull();

    // Rejects both positive depreciation and appreciation
    expect(() =>
      validatePhysicalAssetRules({
        acquisitionValue: Money.fromString("100000000.00"),
        currentValue: Money.fromString("100000000.00"),
        annualDepreciationRate: "5.00",
        annualAppreciationRate: "3.00",
        annualTaxAmount: null,
      }),
    ).toThrow(ValidationError);

    // Rejects non-positive acquisitionValue
    expect(() =>
      validatePhysicalAssetRules({
        acquisitionValue: Money.zero(),
        currentValue: Money.zero(),
        annualDepreciationRate: null,
        annualAppreciationRate: null,
        annualTaxAmount: null,
      }),
    ).toThrow(ValidationError);

    // Rejects negative tax or out-of-range rate
    expect(() =>
      validatePhysicalAssetRules({
        acquisitionValue: Money.fromString("10000000.00"),
        currentValue: Money.fromString("9000000.00"),
        annualDepreciationRate: "120",
        annualAppreciationRate: null,
        annualTaxAmount: null,
      }),
    ).toThrow(ValidationError);
  });

  it("computes exact 1-year projected value and net annual holding impact for depreciating & appreciating assets", () => {
    // Depreciating car: 250M -> 200M, 10% dep, 4M annual tax
    const carValuation = computePhysicalAssetValuation({
      acquisitionValue: Money.fromString("250000000.00"),
      currentValue: Money.fromString("200000000.00"),
      annualDepreciationRate: "10.00",
      annualAppreciationRate: null,
      annualTaxAmount: Money.fromString("4000000.00"),
    });
    expect(carValuation.unrealizedGainLoss.toDecimalString()).toBe(
      "-50000000.00",
    );
    expect(carValuation.projectedOneYearValue.toDecimalString()).toBe(
      "180000000.00",
    );
    expect(carValuation.netAnnualHoldingImpact.toDecimalString()).toBe(
      "-24000000.00",
    );

    // Appreciating house: 800M -> 1,000M, 5% app, 2M PBB tax
    const houseValuation = computePhysicalAssetValuation({
      acquisitionValue: Money.fromString("800000000.00"),
      currentValue: Money.fromString("1000000000.00"),
      annualDepreciationRate: null,
      annualAppreciationRate: "5.00",
      annualTaxAmount: Money.fromString("2000000.00"),
    });
    expect(houseValuation.unrealizedGainLoss.toDecimalString()).toBe(
      "200000000.00",
    );
    expect(houseValuation.projectedOneYearValue.toDecimalString()).toBe(
      "1050000000.00",
    );
    expect(houseValuation.netAnnualHoldingImpact.toDecimalString()).toBe(
      "48000000.00",
    );
  });

  it("computes Net Worth accurately while excluding CREDIT_CARD/archived accounts and PAID_OFF loans", () => {
    const now = new Date("2026-03-01T00:00:00.000Z");

    const accounts: AccountEntity[] = [
      makeAccount({
        id: "acc_bank",
        type: "BANK",
        isEmergencyFund: true,
        balance: Money.fromString("30000000.00"),
      }),
      makeAccount({
        id: "acc_pocket",
        type: "POCKET",
        balance: Money.fromString("15000000.00"),
      }),
      // Archived account must be excluded
      makeAccount({
        id: "acc_archived",
        type: "CASH",
        isActive: false,
        archivedAt: now,
        balance: Money.fromString("999999.00"),
      }),
      // Credit card must be excluded from liquid cash
      makeAccount({
        id: "acc_cc",
        type: "CREDIT_CARD",
        balance: Money.fromString("5000000.00"),
        creditLimit: Money.fromString("20000000.00"),
        availableLimit: Money.fromString("15000000.00"),
      }),
    ];

    const investments: InvestmentWithTransactionEntity[] = [
      {
        id: "inv_1",
        householdId: "hh_a",
        transactionId: "tx_1",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        action: "BUY",
        units: "10.0000",
        unitPrice: Money.fromString("10000.00"),
        fee: Money.fromString("15000.00"),
        totalAmount: Money.fromString("10015000.00"),
        financialTargetId: null,
        createdAt: now,
        updatedAt: now,
        transactionDate: now,
        periodYm: "2026-03",
        memberId: "owner_a",
        accountSourceId: "acc_bank",
        accountDestId: null,
        note: null,
      },
    ];

    const marketValues: AssetMarketValueEntity[] = [
      {
        id: "mv_1",
        householdId: "hh_a",
        instrumentType: "STOCK",
        tickerOrName: "BBCA",
        currentPrice: Money.fromString("11000.00"),
        updatedAt: now,
      },
    ];

    const physicalAssets: PhysicalAssetEntity[] = [
      makePhysicalAsset({
        id: "pa_house",
        assetType: "PROPERTY",
        acquisitionValue: Money.fromString("500000000.00"),
        currentValue: Money.fromString("650000000.00"),
        annualTaxAmount: Money.fromString("1500000.00"),
      }),
      makePhysicalAsset({
        id: "pa_gold",
        assetType: "PHYSICAL_GOLD",
        acquisitionValue: Money.fromString("20000000.00"),
        currentValue: Money.fromString("25000000.00"),
      }),
    ];

    const loans: NetWorthLoanSnapshot[] = [
      {
        id: "loan_active",
        type: "BANK_LOAN",
        remainingPrincipal: Money.fromString("120000000.00"),
        status: "ACTIVE",
      },
      {
        id: "loan_cc",
        type: "CREDIT_CARD",
        remainingPrincipal: Money.fromString("5000000.00"),
        status: "ACTIVE",
      },
      // Paid off loan must be excluded
      {
        id: "loan_paid",
        type: "OTHER",
        remainingPrincipal: Money.fromString("1000000.00"),
        status: "PAID_OFF",
      },
    ];

    const summary = computeNetWorthSummary({
      accounts,
      investments,
      marketValues,
      physicalAssets,
      loans,
    });

    // Cash: 30M + 15M = 45M; Investments: 10*100*11,000 = 11M -> Derived Liquid = 56M
    expect(summary.derivedLiquidAssets.totalCashAndBank.toDecimalString()).toBe(
      "45000000.00",
    );
    expect(
      summary.derivedLiquidAssets.totalEmergencyFund.toDecimalString(),
    ).toBe("30000000.00");
    expect(summary.derivedLiquidAssets.totalInvestments.toDecimalString()).toBe(
      "11000000.00",
    );
    expect(summary.totalDerivedLiquidAssets.toDecimalString()).toBe(
      "56000000.00",
    );

    // Physical: 650M + 25M = 675M
    expect(summary.totalPhysicalAssets.toDecimalString()).toBe("675000000.00");
    expect(summary.totalAssets.toDecimalString()).toBe("731000000.00");

    // Debt: 120M + 5M = 125M
    expect(summary.totalRemainingDebt.toDecimalString()).toBe("125000000.00");
    expect(summary.debt.activeLoansCount).toBe(2);

    // Net Worth: 731M - 125M = 606M
    expect(summary.netWorth.toDecimalString()).toBe("606000000.00");
  });

  it("handles negative Net Worth cleanly when remaining debt exceeds total assets", () => {
    const summary = computeNetWorthSummary({
      accounts: [
        makeAccount({
          id: "acc_1",
          type: "BANK",
          balance: Money.fromString("10000000.00"),
        }),
      ],
      investments: [],
      marketValues: [],
      physicalAssets: [],
      loans: [
        {
          id: "loan_1",
          type: "BANK_LOAN",
          remainingPrincipal: Money.fromString("25000000.00"),
          status: "ACTIVE",
        },
      ],
    });

    expect(summary.netWorth.toDecimalString()).toBe("-15000000.00");
  });
});

describe("Physical Asset & Net Worth Use Cases (unit)", () => {
  it("enforces wealth menu RBAC and defaults currentValue to acquisitionValue", async () => {
    const createdEntity = makePhysicalAsset({
      id: "pa_1",
      assetType: "ELECTRONICS",
      acquisitionValue: Money.fromString("18000000.00"),
      currentValue: Money.fromString("18000000.00"),
    });

    const repo: PhysicalAssetRepository = {
      list: vi.fn().mockResolvedValue([]),
      findById: vi.fn().mockResolvedValue(createdEntity),
      financialTargetExistsInHousehold: vi.fn().mockResolvedValue(true),
      create: vi.fn().mockResolvedValue(createdEntity),
      update: vi.fn(),
      delete: vi.fn(),
      loadNetWorthDataset: vi.fn(),
    };

    const childWithoutWealth = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
    });

    await expect(
      new GetNetWorthSummaryUseCase(repo).execute(childWithoutWealth),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      new CreatePhysicalAssetUseCase(repo).execute(childWithoutWealth, {
        assetType: "ELECTRONICS",
        name: "MacBook",
        detail: null,
        acquisitionValue: Money.fromString("18000000.00"),
        annualDepreciationRate: null,
        annualAppreciationRate: null,
        annualTaxAmount: null,
        financialTargetId: null,
        acquiredAt: null,
      }),
    ).rejects.toThrow(ForbiddenError);

    const dto = await new CreatePhysicalAssetUseCase(repo).execute(
      makeContext(),
      {
        assetType: "ELECTRONICS",
        name: "MacBook",
        detail: null,
        acquisitionValue: Money.fromString("18000000.00"),
        annualDepreciationRate: null,
        annualAppreciationRate: null,
        annualTaxAmount: null,
        financialTargetId: null,
        acquiredAt: null,
      },
    );
    expect(dto.currentValue).toBe("18000000.00");
    expect(dto.unrealizedGainLoss).toBe("0.00");
  });
});
