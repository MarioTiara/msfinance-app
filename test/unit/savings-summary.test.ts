import { describe, expect, it, vi } from "vitest";
import { GetSavingsSummaryUseCase } from "@/modules/ledger/application/get-savings-summary.usecase";
import type {
  PocketRawTransaction,
  SavingsPocketAccount,
  SinkingFundRawData,
} from "@/modules/ledger/domain/savings-summary.entity";
import type { SavingsSummaryRepository } from "@/modules/ledger/domain/savings-summary.repository";
import {
  aggregateSavingsSummary,
  classifyPocketMovement,
  computePocketSummary,
  computeSinkingFundSummary,
} from "@/modules/ledger/domain/savings-summary.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError } from "@/shared/domain/errors";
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

describe("Savings & Sinking Funds domain calculations (unit)", () => {
  it("classifies pocket inflows (DEBIT) and withdrawals (CREDIT) across transaction types", () => {
    expect(
      classifyPocketMovement("p_1", {
        type: "SAVING",
        amount: Money.fromString("500000.00"),
        accountSourceId: "bank_1",
        accountDestId: "p_1",
      }),
    ).toEqual({
      direction: "DEBIT",
      amount: Money.fromString("500000.00"),
      signedDelta: Money.fromString("500000.00"),
    });

    expect(
      classifyPocketMovement("p_1", {
        type: "EXPENSE",
        amount: Money.fromString("125000.50"),
        accountSourceId: "p_1",
        accountDestId: null,
      }),
    ).toEqual({
      direction: "CREDIT",
      amount: Money.fromString("125000.50"),
      signedDelta: Money.fromString("-125000.50"),
    });

    expect(
      classifyPocketMovement("p_1", {
        type: "ADJUSTMENT",
        amount: Money.fromString("-10000.00"),
        accountSourceId: null,
        accountDestId: "p_1",
      }),
    ).toEqual({
      direction: "CREDIT",
      amount: Money.fromString("10000.00"),
      signedDelta: Money.fromString("-10000.00"),
    });
  });

  it("computes exact opening/closing running balances, monthly net cashflow, and history", () => {
    // Pocket started with 1,000,000 initial balance; live current balance after 3 txs = 2,200,000
    const pocket: SavingsPocketAccount = {
      id: "p_ef",
      householdId: "hh_a",
      ownerMemberId: "owner_a",
      name: "Emergency Fund",
      type: "POCKET",
      isShared: true,
      isEmergencyFund: true,
      balance: Money.fromString("2200000.00"),
      isActive: true,
    };

    const transactions: PocketRawTransaction[] = [
      {
        id: "tx_1",
        date: new Date("2026-01-05T10:00:00.000Z"),
        periodYm: "2026-01",
        type: "SAVING",
        amount: Money.fromString("1000000.00"),
        accountSourceId: "bank_1",
        accountDestId: "p_ef",
        categoryId: null,
        categoryName: null,
        memberId: "owner_a",
        memberName: "Mario",
        note: "Jan save",
      },
      {
        id: "tx_2",
        date: new Date("2026-01-20T10:00:00.000Z"),
        periodYm: "2026-01",
        type: "EXPENSE",
        amount: Money.fromString("300000.00"),
        accountSourceId: "p_ef",
        accountDestId: null,
        categoryId: "cat_med",
        categoryName: "Medical",
        memberId: "owner_a",
        memberName: "Mario",
        note: "Clinic visit",
      },
      {
        id: "tx_3",
        date: new Date("2026-02-03T10:00:00.000Z"),
        periodYm: "2026-02",
        type: "SAVING",
        amount: Money.fromString("500000.00"),
        accountSourceId: null,
        accountDestId: "p_ef",
        categoryId: null,
        categoryName: null,
        memberId: "owner_a",
        memberName: "Mario",
        note: "Feb bonus save",
      },
    ];

    const janSummary = computePocketSummary(pocket, transactions, "2026-01");
    expect(janSummary.openingBalance.toDecimalString()).toBe("1000000.00");
    expect(janSummary.periodInflow.toDecimalString()).toBe("1000000.00");
    expect(janSummary.periodWithdrawal.toDecimalString()).toBe("300000.00");
    expect(janSummary.periodNetCashflow.toDecimalString()).toBe("700000.00");
    expect(janSummary.closingBalance.toDecimalString()).toBe("1700000.00");
    expect(janSummary.currentBalance.toDecimalString()).toBe("2200000.00");
    expect(janSummary.entries).toHaveLength(2);
    expect(janSummary.entries[0]?.runningBalance.toDecimalString()).toBe(
      "2000000.00",
    );
    expect(janSummary.entries[1]?.runningBalance.toDecimalString()).toBe(
      "1700000.00",
    );
    expect(janSummary.monthlyHistory).toHaveLength(2);

    const febSummary = computePocketSummary(pocket, transactions, "2026-02");
    expect(febSummary.openingBalance.toDecimalString()).toBe("1700000.00");
    expect(febSummary.periodInflow.toDecimalString()).toBe("500000.00");
    expect(febSummary.periodWithdrawal.toDecimalString()).toBe("0.00");
    expect(febSummary.periodNetCashflow.toDecimalString()).toBe("500000.00");
    expect(febSummary.closingBalance.toDecimalString()).toBe("2200000.00");
    expect(febSummary.entries).toHaveLength(1);
    expect(febSummary.entries[0]?.runningBalance.toDecimalString()).toBe(
      "2200000.00",
    );
  });

  it("computes sinking fund accumulated running balance and monthly net cashflow", () => {
    const raw: SinkingFundRawData = {
      categoryId: "cat_tax",
      categoryName: "Vehicle Tax",
      parentId: "cat_occ",
      isActive: true,
      allocations: [
        { periodYm: "2026-01", plannedAmount: Money.fromString("300000.00") },
        { periodYm: "2026-02", plannedAmount: Money.fromString("300000.00") },
        { periodYm: "2026-03", plannedAmount: Money.fromString("300000.00") },
      ],
      expenses: [
        { periodYm: "2026-02", amount: Money.fromString("450000.00") },
      ],
    };

    const febSf = computeSinkingFundSummary(raw, "2026-02");
    expect(febSf.totalAllocated.toDecimalString()).toBe("600000.00");
    expect(febSf.totalSpent.toDecimalString()).toBe("450000.00");
    expect(febSf.runningBalance.toDecimalString()).toBe("150000.00");
    expect(febSf.periodAllocated.toDecimalString()).toBe("300000.00");
    expect(febSf.periodSpent.toDecimalString()).toBe("450000.00");
    expect(febSf.periodNetCashflow.toDecimalString()).toBe("-150000.00");

    const summary = aggregateSavingsSummary({
      householdId: "hh_a",
      periodYm: "2026-02",
      pockets: [],
      transactions: [],
      sinkingFunds: [raw],
    });
    expect(summary.totals.totalSinkingFundBalance.toDecimalString()).toBe(
      "150000.00",
    );
  });
});

describe("GetSavingsSummaryUseCase (unit)", () => {
  it("enforces budgets menu access and forwards visibility/category filters", async () => {
    const repo: SavingsSummaryRepository = {
      listSavingsPockets: vi.fn().mockResolvedValue([]),
      listPocketTransactions: vi.fn().mockResolvedValue([]),
      listSinkingFundsData: vi.fn().mockResolvedValue([]),
    };

    const useCase = new GetSavingsSummaryUseCase(repo);

    // Member without "budgets" menu is denied
    await expect(
      useCase.execute(
        makeContext({
          memberId: "child_a",
          role: "MEMBER",
          allowedMenus: ["transactions"],
        }),
        { includeArchived: false },
      ),
    ).rejects.toThrow(ForbiddenError);

    // Restricted member with "budgets" menu gets visibility & allowedCategoryIds forwarded
    await useCase.execute(
      makeContext({
        memberId: "adik_a",
        role: "MEMBER",
        allowedMenus: ["budgets"],
        visibleMemberIds: ["adik_a"],
        isCategoryRestricted: true,
        allowedCategoryIds: ["cat_sf_1"],
      }),
      { periodYm: "2026-02", includeArchived: false },
    );

    expect(repo.listSavingsPockets).toHaveBeenCalledWith("hh_a", {
      accountId: undefined,
      includeArchived: false,
      visibleMemberIds: ["adik_a"],
    });
    expect(repo.listSinkingFundsData).toHaveBeenCalledWith("hh_a", {
      includeArchived: false,
      visibleMemberIds: ["adik_a"],
      allowedCategoryIds: ["cat_sf_1"],
    });
  });
});
