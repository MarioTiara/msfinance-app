import { describe, expect, it, vi } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import { PayLoanInstallmentUseCase } from "@/modules/debt/application/pay-loan-installment.usecase";
import type {
  LoanEntity,
  LoanInstallmentEntity,
} from "@/modules/debt/domain/loan.entity";
import {
  computeDebtPaymentEffects,
  computeDebtPaymentRollbackEffects,
} from "@/modules/debt/domain/loan.rules";
import { DeleteTransactionUseCase } from "@/modules/ledger/application/delete-transaction.usecase";
import { RecordTransactionUseCase } from "@/modules/ledger/application/record-transaction.usecase";
import type {
  LedgerRepository,
  LedgerUnitOfWork,
} from "@/modules/ledger/domain/ledger.repository";
import type { TransactionEntity } from "@/modules/ledger/domain/transaction.entity";
import {
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
} from "@/modules/ledger/domain/transaction.rules";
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
  const now = new Date("2026-02-01T00:00:00.000Z");
  return {
    id: "acc_bank",
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: "BCA Main",
    type: "BANK",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.fromString("10000000.00"),
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeLoan(overrides?: Partial<LoanEntity>): LoanEntity {
  const now = new Date("2026-01-15T00:00:00.000Z");
  return {
    id: "loan_1",
    householdId: "hh_a",
    accountId: null,
    categoryId: "cat_bills",
    name: "Motor Loan",
    type: "BANK_LOAN",
    paymentScheme: "FIXED",
    principalAmount: Money.fromString("6000000.00"),
    totalPayable: Money.fromString("6600000.00"),
    remainingPrincipal: Money.fromString("6000000.00"),
    tenorMonth: 2,
    installmentAmount: Money.fromString("3300000.00"),
    interestRate: "10.00",
    dueDay: 15,
    status: "ACTIVE",
    startDate: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeInstallment(
  overrides?: Partial<LoanInstallmentEntity>,
): LoanInstallmentEntity {
  const now = new Date("2026-01-15T00:00:00.000Z");
  return {
    id: "inst_1",
    householdId: "hh_a",
    loanId: "loan_1",
    installmentNo: 1,
    dueDate: new Date("2026-02-15T00:00:00.000Z"),
    principalAmount: Money.fromString("3000000.00"),
    interestAmount: Money.fromString("300000.00"),
    totalAmount: Money.fromString("3300000.00"),
    status: "UNPAID",
    paidAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTxEntity(
  overrides?: Partial<TransactionEntity>,
): TransactionEntity {
  const now = new Date("2026-02-10T00:00:00.000Z");
  return {
    id: "tx_debt_1",
    householdId: "hh_a",
    memberId: "owner_a",
    date: now,
    periodYm: "2026-02",
    type: "DEBT_PAYMENT",
    amount: Money.fromString("3300000.00"),
    categoryId: "cat_bills",
    accountSourceId: "acc_bank",
    accountDestId: null,
    financialTargetId: null,
    eventBudgetId: null,
    eventBudgetItemId: null,
    loanInstallmentId: "inst_1",
    isReimbursable: false,
    isSplit: false,
    note: "Debt payment: Motor Loan (#1/2)",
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

describe("Debt payment domain math & rollback rules (unit)", () => {
  it("computes remainingPrincipal reduction and auto-marks PAID_OFF on final installment", () => {
    const loan = makeLoan();
    const inst1 = makeInstallment();

    // First of 2 unpaid installments -> stays ACTIVE
    const firstEffects = computeDebtPaymentEffects({
      loan,
      installment: inst1,
      unpaidInstallmentsCount: 2,
      accountSourceId: "acc_bank",
      paymentAmount: null,
      creditCardLimits: null,
    });
    expect(firstEffects.resolvedAmount.toDecimalString()).toBe("3300000.00");
    expect(firstEffects.nextRemainingPrincipal.toDecimalString()).toBe(
      "3000000.00",
    );
    expect(firstEffects.nextLoanStatus).toBe("ACTIVE");
    expect(firstEffects.nextCreditCardAvailableLimit).toBeNull();

    // Final unpaid installment -> becomes PAID_OFF with 0.00 remaining
    const finalEffects = computeDebtPaymentEffects({
      loan: makeLoan({ remainingPrincipal: Money.fromString("3000000.00") }),
      installment: makeInstallment({ id: "inst_2", installmentNo: 2 }),
      unpaidInstallmentsCount: 1,
      accountSourceId: "acc_bank",
      paymentAmount: null,
      creditCardLimits: null,
    });
    expect(finalEffects.nextRemainingPrincipal.toDecimalString()).toBe("0.00");
    expect(finalEffects.nextLoanStatus).toBe("PAID_OFF");
  });

  it("restores Credit Card availableLimit capped at creditLimit and reverses accurately on rollback", () => {
    const ccLoan = makeLoan({
      type: "CREDIT_CARD",
      paymentScheme: "CC_INSTALLMENT",
      accountId: "acc_cc",
      principalAmount: Money.fromString("3000000.00"),
      totalPayable: Money.fromString("3000000.00"),
      remainingPrincipal: Money.fromString("3000000.00"),
      tenorMonth: 3,
    });
    const inst = makeInstallment({
      principalAmount: Money.fromString("1000000.00"),
      interestAmount: Money.zero(),
      totalAmount: Money.fromString("1000000.00"),
    });

    // Normal restoration: 7M + 1M = 8M (creditLimit 10M)
    const payEffects = computeDebtPaymentEffects({
      loan: ccLoan,
      installment: inst,
      unpaidInstallmentsCount: 3,
      accountSourceId: "acc_bank",
      paymentAmount: null,
      creditCardLimits: {
        creditLimit: Money.fromString("10000000.00"),
        availableLimit: Money.fromString("7000000.00"),
      },
    });
    expect(payEffects.nextCreditCardAvailableLimit?.toDecimalString()).toBe(
      "8000000.00",
    );
    expect(payEffects.restoredCreditCardLimit?.toDecimalString()).toBe(
      "1000000.00",
    );

    // Capped at creditLimit if creditLimit was lowered after loan creation
    const cappedEffects = computeDebtPaymentEffects({
      loan: ccLoan,
      installment: inst,
      unpaidInstallmentsCount: 3,
      accountSourceId: "acc_bank",
      paymentAmount: null,
      creditCardLimits: {
        creditLimit: Money.fromString("7500000.00"),
        availableLimit: Money.fromString("7000000.00"),
      },
    });
    expect(cappedEffects.nextCreditCardAvailableLimit?.toDecimalString()).toBe(
      "7500000.00",
    );
    expect(cappedEffects.restoredCreditCardLimit?.toDecimalString()).toBe(
      "500000.00",
    );

    // Rollback restores remainingPrincipal, reverts PAID_OFF -> ACTIVE, and re-deducts CC availableLimit
    const rollback = computeDebtPaymentRollbackEffects({
      loan: {
        ...ccLoan,
        remainingPrincipal: Money.zero(),
      },
      installment: inst,
      creditCardAvailableLimit: Money.fromString("8000000.00"),
    });
    expect(rollback.nextRemainingPrincipal.toDecimalString()).toBe("1000000.00");
    expect(rollback.nextLoanStatus).toBe("ACTIVE");
    expect(rollback.nextCreditCardAvailableLimit?.toDecimalString()).toBe(
      "7000000.00",
    );
  });

  it("rejects paying an already-PAID installment, mismatched loan, or same CC account", () => {
    const loan = makeLoan({
      type: "CREDIT_CARD",
      paymentScheme: "CC_FULL",
      accountId: "acc_cc",
    });

    expect(() =>
      computeDebtPaymentEffects({
        loan,
        installment: makeInstallment({ status: "PAID" }),
        unpaidInstallmentsCount: 0,
        accountSourceId: "acc_bank",
        paymentAmount: null,
        creditCardLimits: null,
      }),
    ).toThrow(ConflictError);

    expect(() =>
      computeDebtPaymentEffects({
        loan,
        installment: makeInstallment({ loanId: "other_loan" }),
        unpaidInstallmentsCount: 1,
        accountSourceId: "acc_bank",
        paymentAmount: null,
        creditCardLimits: null,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      computeDebtPaymentEffects({
        loan,
        installment: makeInstallment(),
        unpaidInstallmentsCount: 1,
        accountSourceId: "acc_cc",
        paymentAmount: null,
        creditCardLimits: null,
      }),
    ).toThrow(ValidationError);

    // DEBT_PAYMENT balance delta & exact inversion
    const deltas = computeTransactionBalanceDeltas({
      type: "DEBT_PAYMENT",
      amount: Money.fromString("1250000.00"),
      accountSourceId: "acc_bank",
      accountDestId: null,
    });
    expect(deltas).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("-1250000.00") },
    ]);
    expect(invertBalanceDeltas(deltas)).toEqual([
      { accountId: "acc_bank", delta: Money.fromString("1250000.00") },
    ]);
  });
});

describe("Debt Payment & Rollback Use Cases (unit)", () => {
  it("enforces debt menu RBAC on PayLoanInstallmentUseCase and unified RecordTransactionUseCase", async () => {
    const { repo } = createMockLedgerRepo({});
    const childWithoutDebt = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
    });

    await expect(
      new PayLoanInstallmentUseCase(repo).execute(
        childWithoutDebt,
        "loan_1",
        "inst_1",
        {
          accountSourceId: "acc_bank",
          amount: null,
          date: new Date("2026-02-10T00:00:00.000Z"),
          note: null,
        },
      ),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      new RecordTransactionUseCase(repo).execute(childWithoutDebt, {
        date: new Date("2026-02-10T00:00:00.000Z"),
        type: "DEBT_PAYMENT",
        loanInstallmentId: "inst_1",
        accountSourceId: "acc_bank",
        accountDestId: null,
        categoryId: null,
        adminFee: null,
        adminFeeCategoryId: null,
        incomeCategoryId: null,
        isReimbursable: false,
        isSplit: false,
        note: null,
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("orchestrates CC debt payment and atomic delete rollback via LedgerUnitOfWork", async () => {
    const bank = makeAccount({ id: "acc_bank", balance: Money.fromString("10000000.00") });
    const cc = makeAccount({
      id: "acc_cc",
      type: "CREDIT_CARD",
      creditLimit: Money.fromString("10000000.00"),
      availableLimit: Money.fromString("7000000.00"),
    });
    const ccLoan = makeLoan({
      type: "CREDIT_CARD",
      paymentScheme: "CC_FULL",
      accountId: "acc_cc",
      categoryId: "cat_bills",
      principalAmount: Money.fromString("3000000.00"),
      totalPayable: Money.fromString("3000000.00"),
      remainingPrincipal: Money.fromString("3000000.00"),
      tenorMonth: 1,
    });
    const inst = makeInstallment({
      principalAmount: Money.fromString("3000000.00"),
      interestAmount: Money.zero(),
      totalAmount: Money.fromString("3000000.00"),
    });
    const paidInst: LoanInstallmentEntity = {
      ...inst,
      status: "PAID",
      paidAt: new Date("2026-02-10T00:00:00.000Z"),
    };
    const paidOffLoan: LoanEntity = {
      ...ccLoan,
      remainingPrincipal: Money.zero(),
      status: "PAID_OFF",
    };
    const restoredCc: AccountEntity = {
      ...cc,
      availableLimit: Money.fromString("10000000.00"),
    };
    const createdTx = makeTxEntity({
      amount: Money.fromString("3000000.00"),
      categoryId: "cat_bills",
      loanInstallmentId: "inst_1",
    });

    const { repo, uow } = createMockLedgerRepo({
      findAccountById: vi.fn(async (_hh, id) => {
        if (id === "acc_bank") return bank;
        if (id === "acc_cc") return cc;
        return null;
      }),
      findLoanInstallmentWithLoan: vi.fn().mockResolvedValue({
        installment: inst,
        loan: ccLoan,
        unpaidInstallmentsCount: 1,
      }),
      markLoanInstallmentPaid: vi.fn().mockResolvedValue(paidInst),
      updateLoanRemainingAndStatus: vi.fn().mockResolvedValue(paidOffLoan),
      setCreditCardAvailableLimit: vi.fn().mockResolvedValue(restoredCc),
      createTransaction: vi.fn().mockResolvedValue(createdTx),
    });

    const payRes = await new PayLoanInstallmentUseCase(repo).execute(
      makeContext(),
      "loan_1",
      "inst_1",
      {
        accountSourceId: "acc_bank",
        amount: null,
        date: new Date("2026-02-10T00:00:00.000Z"),
        note: null,
      },
    );

    expect(payRes.loan.status).toBe("PAID_OFF");
    expect(payRes.loan.remainingPrincipal).toBe("0.00");
    expect(payRes.loan.accountAvailableLimit).toBe("10000000.00");
    expect(payRes.installment.status).toBe("PAID");
    expect(payRes.transaction.categoryId).toBe("cat_bills");
    expect(uow.applyAccountBalanceDeltas).toHaveBeenCalledWith("hh_a", [
      { accountId: "acc_bank", delta: Money.fromString("-3000000.00") },
    ]);
    expect(uow.ensureMonthlyBudgetForPeriod).toHaveBeenCalledWith(
      "hh_a",
      "2026-02",
    );

    // Now test atomic DeleteTransactionUseCase rollback on that DEBT_PAYMENT
    const rollbackSetup = createMockLedgerRepo({
      findTransactionById: vi.fn().mockResolvedValue(createdTx),
      findLoanInstallmentWithLoan: vi.fn().mockResolvedValue({
        installment: paidInst,
        loan: paidOffLoan,
        unpaidInstallmentsCount: 0,
      }),
      findAccountById: vi.fn().mockResolvedValue(restoredCc),
      markLoanInstallmentUnpaid: vi.fn().mockResolvedValue(inst),
      updateLoanRemainingAndStatus: vi.fn().mockResolvedValue(ccLoan),
      setCreditCardAvailableLimit: vi.fn().mockResolvedValue(cc),
      deleteTransaction: vi.fn().mockResolvedValue(true),
    });

    const delRes = await new DeleteTransactionUseCase(
      rollbackSetup.repo,
    ).execute(makeContext(), createdTx.id);

    expect(delRes.deleted).toBe(true);
    expect(delRes.reversedDeltas).toEqual([
      { accountId: "acc_bank", delta: "3000000.00" },
    ]);
    expect(delRes.reversedDebtPayment?.loan.status).toBe("ACTIVE");
    expect(delRes.reversedDebtPayment?.loan.remainingPrincipal).toBe(
      "3000000.00",
    );
    expect(delRes.reversedDebtPayment?.loan.accountAvailableLimit).toBe(
      "7000000.00",
    );
    expect(delRes.reversedDebtPayment?.installment.status).toBe("UNPAID");
  });
});
