import { describe, expect, it, vi } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import { DeleteTransactionUseCase } from "@/modules/ledger/application/delete-transaction.usecase";
import { RecordTransactionUseCase } from "@/modules/ledger/application/record-transaction.usecase";
import { UpdateTransactionUseCase } from "@/modules/ledger/application/update-transaction.usecase";
import type {
  LedgerRepository,
  LedgerUnitOfWork,
} from "@/modules/ledger/domain/ledger.repository";
import {
  formatPeriodYm,
  type TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import {
  computeAdjustmentDelta,
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
  mergeBalanceDeltas,
  validateCoreTransactionRules,
} from "@/modules/ledger/domain/transaction.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ValidationError } from "@/shared/domain/errors";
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

function makeAccount(id: string, balance: string): AccountEntity {
  const now = new Date();
  return {
    id,
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: `Account ${id}`,
    type: "BANK",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.fromString(balance),
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeTxEntity(
  overrides: Partial<TransactionEntity> & {
    id: string;
    type: TransactionEntity["type"];
    amount: Money;
  },
): TransactionEntity {
  const now = new Date("2026-12-15T10:00:00.000Z");
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    date: now,
    periodYm: "2026-12",
    categoryId: null,
    accountSourceId: null,
    accountDestId: null,
    financialTargetId: null,
    eventBudgetId: null,
    eventBudgetItemId: null,
    loanInstallmentId: null,
    isReimbursable: false,
    isSplit: false,
    note: null,
    createdBy: "owner_a",
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockLedgerRepo(
  uowOverrides: Partial<LedgerUnitOfWork>,
): { repo: LedgerRepository; uow: LedgerUnitOfWork } {
  const uow: LedgerUnitOfWork = {
    findAccountById: vi.fn().mockResolvedValue(null),
    applyAccountBalanceDeltas: vi.fn().mockResolvedValue(undefined),
    findCategoryById: vi.fn().mockResolvedValue(null),
    findDuplicateCategory: vi.fn().mockResolvedValue(null),
    createCategory: vi.fn(),
    memberExistsInHousehold: vi.fn().mockResolvedValue(true),
    findTransactionById: vi.fn().mockResolvedValue(null),
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
    deleteTransaction: vi.fn().mockResolvedValue(true),
    ensureMonthlyBudgetForPeriod: vi.fn().mockResolvedValue(undefined),
    findLoanInstallmentWithLoan: vi.fn().mockResolvedValue(null),
    markLoanInstallmentPaid: vi.fn(),
    markLoanInstallmentUnpaid: vi.fn(),
    updateLoanRemainingAndStatus: vi.fn(),
    setCreditCardAvailableLimit: vi.fn(),
    findInvestmentByTransactionId: vi.fn().mockResolvedValue(null),
    listInstrumentInvestments: vi.fn().mockResolvedValue([]),
    requireActiveFinancialTarget: vi.fn().mockResolvedValue(undefined),
    applyFinancialTargetDeltas: vi.fn().mockResolvedValue(undefined),
    resolveAndValidateEventBudgetLink: vi
      .fn()
      .mockResolvedValue({ eventBudgetId: null, eventBudgetItemId: null }),
    ...uowOverrides,
  };

  const repo: LedgerRepository = {
    list: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    findById: vi.fn().mockResolvedValue(null),
    runInTransaction: vi.fn(async (work) => work(uow)),
  };

  return { repo, uow };
}

describe("Ledger domain rules & balance delta math (unit)", () => {
  it("computes and inverts exact balance deltas for all 5 core transaction types", () => {
    expect(formatPeriodYm(new Date("2026-02-01T00:00:00.000Z"))).toBe("2026-02");

    // INCOME
    const incomeDeltas = computeTransactionBalanceDeltas({
      type: "INCOME",
      amount: Money.fromString("5000000.00"),
      accountSourceId: null,
      accountDestId: "acc_bank",
    });
    expect(incomeDeltas).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("5000000.00") },
    ]);

    // EXPENSE
    const expenseDeltas = computeTransactionBalanceDeltas({
      type: "EXPENSE",
      amount: Money.fromString("125000.50"),
      accountSourceId: "acc_bank",
      accountDestId: null,
    });
    expect(expenseDeltas).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("-125000.50") },
    ]);
    expect(invertBalanceDeltas(expenseDeltas)).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("125000.50") },
    ]);

    // SAVING (internal vs external)
    const internalSaving = computeTransactionBalanceDeltas({
      type: "SAVING",
      amount: Money.fromString("1000000.00"),
      accountSourceId: "acc_bank",
      accountDestId: "acc_pocket",
    });
    expect(internalSaving).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("-1000000.00") },
      { accountId: "acc_pocket", delta: Money.fromString("1000000.00") },
    ]);

    const externalSaving = computeTransactionBalanceDeltas({
      type: "SAVING",
      amount: Money.fromString("750000.00"),
      accountSourceId: null,
      accountDestId: "acc_pocket",
    });
    expect(externalSaving).toEqual([
      { accountId: "acc_pocket", delta: Money.fromString("750000.00") },
    ]);

    // TRANSFER + adminFee merged deltas
    const transferDeltas = computeTransactionBalanceDeltas({
      type: "TRANSFER",
      amount: Money.fromString("500000.00"),
      accountSourceId: "acc_bank",
      accountDestId: "acc_ewallet",
    });
    const feeDeltas = computeTransactionBalanceDeltas({
      type: "EXPENSE",
      amount: Money.fromString("6500.00"),
      accountSourceId: "acc_bank",
      accountDestId: null,
    });
    expect(mergeBalanceDeltas([...transferDeltas, ...feeDeltas])).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("-506500.00") },
      { accountId: "acc_ewallet", delta: Money.fromString("500000.00") },
    ]);

    // ADJUSTMENT delta calculation
    const adjDelta = computeAdjustmentDelta(
      Money.fromString("500000.00"),
      Money.fromString("475250.50"),
    );
    expect(adjDelta.toDecimalString()).toBe("-24749.50");
  });

  it("rejects invalid transaction combinations in validateCoreTransactionRules", () => {
    // Same account TRANSFER
    expect(() =>
      validateCoreTransactionRules({
        type: "TRANSFER",
        amount: Money.fromString("100000.00"),
        accountSourceId: "acc_1",
        accountDestId: "acc_1",
      }),
    ).toThrow(ValidationError);

    // Negative adminFee or adminFee on non-TRANSFER
    expect(() =>
      validateCoreTransactionRules({
        type: "TRANSFER",
        amount: Money.fromString("100000.00"),
        accountSourceId: "acc_1",
        accountDestId: "acc_2",
        adminFee: Money.fromString("-1000.00"),
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateCoreTransactionRules({
        type: "EXPENSE",
        amount: Money.fromString("100000.00"),
        accountSourceId: "acc_1",
        accountDestId: null,
        adminFee: Money.fromString("2500.00"),
      }),
    ).toThrow(ValidationError);

    // isReimbursable on non-EXPENSE
    expect(() =>
      validateCoreTransactionRules({
        type: "INCOME",
        amount: Money.fromString("100000.00"),
        accountSourceId: null,
        accountDestId: "acc_1",
        isReimbursable: true,
      }),
    ).toThrow(ValidationError);

    // Zero ADJUSTMENT
    expect(() =>
      validateCoreTransactionRules({
        type: "ADJUSTMENT",
        amount: Money.zero(),
        accountSourceId: null,
        accountDestId: "acc_1",
      }),
    ).toThrow(ValidationError);
  });
});

describe("Ledger Use Cases (unit)", () => {
  it("records TRANSFER + adminFee atomically with merged source balance deduction", async () => {
    const bank = makeAccount("acc_bank", "1000000.00");
    const ewallet = makeAccount("acc_ewallet", "200000.00");

    let txSeq = 0;
    const { repo, uow } = createMockLedgerRepo({
      findAccountById: vi.fn(async (_hh, id) => {
        if (id === "acc_bank") return bank;
        if (id === "acc_ewallet") return ewallet;
        return null;
      }),
      createTransaction: vi.fn(async (_hh, input) =>
        makeTxEntity({
          id: `tx_${++txSeq}`,
          type: input.type,
          amount: input.amount,
          accountSourceId: input.accountSourceId,
          accountDestId: input.accountDestId,
          note: input.note,
        }),
      ),
    });

    const useCase = new RecordTransactionUseCase(repo);
    const result = await useCase.execute(makeContext(), {
      date: new Date("2026-12-20T08:00:00.000Z"),
      type: "TRANSFER",
      amount: Money.fromString("300000.00"),
      accountSourceId: "acc_bank",
      accountDestId: "acc_ewallet",
      categoryId: null,
      adminFee: Money.fromString("6500.00"),
      adminFeeCategoryId: null,
      incomeCategoryId: null,
      isReimbursable: false,
      isSplit: false,
      note: "Top up Gopay",
    });

    expect(result.transaction.type).toBe("TRANSFER");
    expect(result.companionTransactions).toHaveLength(1);
    expect(result.companionTransactions[0]?.type).toBe("EXPENSE");
    expect(result.companionTransactions[0]?.amount).toBe("6500.00");

    expect(uow.applyAccountBalanceDeltas).toHaveBeenCalledWith("hh_a", [
      { accountId: "acc_bank", delta: Money.fromString("-306500.00") },
      { accountId: "acc_ewallet", delta: Money.fromString("300000.00") },
    ]);
  });

  it("recalculates exact net balance deltas on Edit and reverses deltas on Delete", async () => {
    const accA = makeAccount("acc_a", "900000.00");
    const accB = makeAccount("acc_b", "500000.00");
    const existingExpense = makeTxEntity({
      id: "tx_1",
      type: "EXPENSE",
      amount: Money.fromString("100000.00"),
      accountSourceId: "acc_a",
    });

    const { repo, uow } = createMockLedgerRepo({
      findTransactionById: vi.fn().mockResolvedValue(existingExpense),
      findAccountById: vi.fn(async (_hh, id) => {
        if (id === "acc_a") return accA;
        if (id === "acc_b") return accB;
        return null;
      }),
      updateTransaction: vi.fn(async (_hh, id, data) =>
        makeTxEntity({
          id,
          type: "EXPENSE",
          amount: data.amount,
          accountSourceId: data.accountSourceId,
          updatedBy: data.updatedBy,
        }),
      ),
    });

    // Edit moves expense from acc_a (100k) to acc_b (150k)
    const updated = await new UpdateTransactionUseCase(repo).execute(
      makeContext({ memberId: "owner_a" }),
      "tx_1",
      {
        amount: Money.fromString("150000.00"),
        accountSourceId: "acc_b",
      },
    );

    expect(uow.applyAccountBalanceDeltas).toHaveBeenCalledWith("hh_a", [
      { accountId: "acc_a", delta: Money.fromString("100000.00") },
      { accountId: "acc_b", delta: Money.fromString("-150000.00") },
    ]);
    expect(updated.updatedBy).toBe("owner_a");

    // Delete reverses original expense on acc_a (+100k)
    const deleted = await new DeleteTransactionUseCase(repo).execute(
      makeContext(),
      "tx_1",
    );
    expect(deleted.deleted).toBe(true);
    expect(deleted.reversedDeltas).toEqual([
      { accountId: "acc_a", delta: "100000.00" },
    ]);
  });
});
