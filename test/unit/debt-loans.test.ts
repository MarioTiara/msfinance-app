import { describe, expect, it, vi } from "vitest";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import {
  CreateLoanUseCase,
  GetLoanUseCase,
  UpdateLoanUseCase,
} from "@/modules/debt/application/loan.usecases";
import type {
  LoanInstallmentEntity,
  LoanWithInstallmentsEntity,
} from "@/modules/debt/domain/loan.entity";
import type {
  LoanRepository,
  LoanUnitOfWork,
} from "@/modules/debt/domain/loan.repository";
import {
  addMonthsClamped,
  buildLoanCreationPlan,
  splitMoneyEqually,
  validateLoanUpdateRules,
} from "@/modules/debt/domain/loan.rules";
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

function makeCreditCardAccount(
  overrides?: Partial<AccountEntity>,
): AccountEntity {
  const now = new Date();
  return {
    id: "cc_1",
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: "BCA Visa Platinum",
    type: "CREDIT_CARD",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.zero(),
    creditLimit: Money.fromString("20000000.00"),
    availableLimit: Money.fromString("20000000.00"),
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCategory(overrides?: Partial<CategoryEntity>): CategoryEntity {
  const now = new Date();
  return {
    id: "cat_bills",
    householdId: "hh_a",
    type: "EXPENSE",
    incomeClass: null,
    parentId: null,
    name: "Installments",
    description: null,
    isSinkingFund: false,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeLoanWithInstallments(
  overrides?: Partial<LoanWithInstallmentsEntity>,
): LoanWithInstallmentsEntity {
  const now = new Date("2026-01-10T00:00:00.000Z");
  const defaultInstallment: LoanInstallmentEntity = {
    id: "inst_1",
    householdId: "hh_a",
    loanId: "loan_1",
    installmentNo: 1,
    dueDate: new Date("2026-02-10T00:00:00.000Z"),
    principalAmount: Money.fromString("1000000.00"),
    interestAmount: Money.fromString("100000.00"),
    totalAmount: Money.fromString("1100000.00"),
    status: "UNPAID",
    paidAt: null,
    createdAt: now,
    updatedAt: now,
  };

  return {
    id: "loan_1",
    householdId: "hh_a",
    accountId: null,
    categoryId: "cat_bills",
    name: "Car Loan",
    type: "BANK_LOAN",
    paymentScheme: "FIXED",
    principalAmount: Money.fromString("1000000.00"),
    totalPayable: Money.fromString("1100000.00"),
    remainingPrincipal: Money.fromString("1000000.00"),
    tenorMonth: 1,
    installmentAmount: Money.fromString("1100000.00"),
    interestRate: "10.00",
    dueDay: 10,
    status: "ACTIVE",
    startDate: now,
    createdAt: now,
    updatedAt: now,
    installments: [defaultInstallment],
    ...overrides,
  };
}

describe("Debt domain math & installment auto-generator (unit)", () => {
  it("splits monetary amounts into exact Decimal parts with zero penny drift", () => {
    // Evenly divisible
    const evenParts = splitMoneyEqually(Money.fromString("12000000.00"), 12);
    expect(evenParts).toHaveLength(12);
    for (const part of evenParts) {
      expect(part.toDecimalString()).toBe("1000000.00");
    }
    expect(Money.sum(evenParts).toDecimalString()).toBe("12000000.00");

    // Non-divisible by 3 (remainder 1 minor unit -> final installment absorbs +0.01)
    const thirds = splitMoneyEqually(Money.fromString("10000000.00"), 3);
    expect(thirds.map((m) => m.toDecimalString())).toEqual([
      "3333333.33",
      "3333333.33",
      "3333333.34",
    ]);
    expect(Money.sum(thirds).toDecimalString()).toBe("10000000.00");

    // Non-divisible by 6 (remainder 4 minor units -> max spread <= 0.01)
    const sixths = splitMoneyEqually(Money.fromString("100.00"), 6);
    expect(sixths.map((m) => m.toDecimalString())).toEqual([
      "16.66",
      "16.66",
      "16.67",
      "16.67",
      "16.67",
      "16.67",
    ]);
    expect(Money.sum(sixths).toDecimalString()).toBe("100.00");

    // Tiny amount never goes negative
    const tiny = splitMoneyEqually(Money.fromString("0.05"), 10);
    expect(tiny.every((p) => !p.isNegative())).toBe(true);
    expect(Money.sum(tiny).toDecimalString()).toBe("0.05");

    // Zero amount produces N zero installments
    const zeros = splitMoneyEqually(Money.zero(), 4);
    expect(zeros.map((m) => m.toDecimalString())).toEqual([
      "0.00",
      "0.00",
      "0.00",
      "0.00",
    ]);
  });

  it("clamps installment due dates cleanly across short months and leap years", () => {
    const jan31NonLeap = new Date("2026-01-31T00:00:00.000Z");
    expect(addMonthsClamped(jan31NonLeap, 1, 31).toISOString()).toBe(
      "2026-02-28T00:00:00.000Z",
    );
    expect(addMonthsClamped(jan31NonLeap, 2, 31).toISOString()).toBe(
      "2026-03-31T00:00:00.000Z",
    );
    expect(addMonthsClamped(jan31NonLeap, 3, 31).toISOString()).toBe(
      "2026-04-30T00:00:00.000Z",
    );

    const jan31Leap = new Date("2028-01-31T00:00:00.000Z");
    expect(addMonthsClamped(jan31Leap, 1, 31).toISOString()).toBe(
      "2028-02-29T00:00:00.000Z",
    );
  });

  it("generates exact FIXED loan installments with principal & interest split", () => {
    const plan = buildLoanCreationPlan({
      type: "BANK_LOAN",
      paymentScheme: "FIXED",
      accountId: null,
      principalAmount: Money.fromString("10000000.00"),
      totalPayable: Money.fromString("11000000.00"),
      tenorMonth: 3,
      installmentAmount: null,
      interestRate: "10",
      dueDay: 25,
      dueDate: null,
      startDate: new Date("2026-01-10T00:00:00.000Z"),
    });

    expect(plan.tenorMonth).toBe(3);
    expect(plan.installmentAmount.toDecimalString()).toBe("3666666.67");
    expect(plan.remainingPrincipal.toDecimalString()).toBe("10000000.00");
    expect(plan.interestRate).toBe("10.00");
    expect(plan.creditCardLimitDeduction).toBeNull();
    expect(plan.installments).toHaveLength(3);

    expect(plan.installments.map((i) => i.installmentNo)).toEqual([1, 2, 3]);
    expect(plan.installments.map((i) => i.dueDate.toISOString())).toEqual([
      "2026-02-25T00:00:00.000Z",
      "2026-03-25T00:00:00.000Z",
      "2026-04-25T00:00:00.000Z",
    ]);

    // Exact sum guarantees: principal, interest, total
    const principalSum = Money.sum(
      plan.installments.map((i) => i.principalAmount),
    );
    const interestSum = Money.sum(
      plan.installments.map((i) => i.interestAmount),
    );
    const totalSum = Money.sum(plan.installments.map((i) => i.totalAmount));

    expect(principalSum.toDecimalString()).toBe("10000000.00");
    expect(interestSum.toDecimalString()).toBe("1000000.00");
    expect(totalSum.toDecimalString()).toBe("11000000.00");

    for (const row of plan.installments) {
      expect(row.principalAmount.add(row.interestAmount).equals(row.totalAmount)).toBe(
        true,
      );
    }
  });

  it("derives FIXED totalPayable from installmentAmount * tenorMonth when totalPayable is omitted", () => {
    const plan = buildLoanCreationPlan({
      type: "OTHER",
      paymentScheme: "FIXED",
      accountId: null,
      principalAmount: Money.fromString("10000000.00"),
      totalPayable: null,
      tenorMonth: 12,
      installmentAmount: Money.fromString("1000000.00"),
      interestRate: null,
      dueDay: 15,
      dueDate: null,
      startDate: new Date("2026-01-05T00:00:00.000Z"),
    });

    expect(plan.totalPayable.toDecimalString()).toBe("12000000.00");
    expect(plan.installments).toHaveLength(12);
    expect(
      Money.sum(plan.installments.map((i) => i.interestAmount)).toDecimalString(),
    ).toBe("2000000.00");
  });

  it("generates 1 installment and CC limit deduction for CC_FULL", () => {
    const plan = buildLoanCreationPlan({
      type: "CREDIT_CARD",
      paymentScheme: "CC_FULL",
      accountId: "cc_1",
      principalAmount: Money.fromString("2500000.00"),
      totalPayable: null,
      tenorMonth: null,
      installmentAmount: null,
      interestRate: null,
      dueDay: null,
      dueDate: new Date("2026-02-20T12:30:00.000Z"),
      startDate: new Date("2026-01-25T00:00:00.000Z"),
    });

    expect(plan.tenorMonth).toBe(1);
    expect(plan.totalPayable.toDecimalString()).toBe("2500000.00");
    expect(plan.creditCardLimitDeduction?.toDecimalString()).toBe("2500000.00");
    expect(plan.dueDay).toBe(20);
    expect(plan.installments).toHaveLength(1);
    expect(plan.installments[0]!.dueDate.toISOString()).toBe(
      "2026-02-20T00:00:00.000Z",
    );
    expect(plan.installments[0]!.principalAmount.toDecimalString()).toBe(
      "2500000.00",
    );
    expect(plan.installments[0]!.interestAmount.toDecimalString()).toBe("0.00");
    expect(plan.installments[0]!.totalAmount.toDecimalString()).toBe(
      "2500000.00",
    );
  });

  it("generates N installments and full principal CC limit deduction for CC_INSTALLMENT", () => {
    const plan = buildLoanCreationPlan({
      type: "CREDIT_CARD",
      paymentScheme: "CC_INSTALLMENT",
      accountId: "cc_1",
      principalAmount: Money.fromString("5000000.00"),
      totalPayable: null,
      tenorMonth: 6,
      installmentAmount: null,
      interestRate: "0",
      dueDay: 18,
      dueDate: null,
      startDate: new Date("2026-01-10T00:00:00.000Z"),
    });

    expect(plan.tenorMonth).toBe(6);
    expect(plan.creditCardLimitDeduction?.toDecimalString()).toBe("5000000.00");
    expect(plan.installments).toHaveLength(6);
    expect(
      Money.sum(plan.installments.map((i) => i.principalAmount)).toDecimalString(),
    ).toBe("5000000.00");
    expect(
      Money.sum(plan.installments.map((i) => i.interestAmount)).toDecimalString(),
    ).toBe("0.00");
    expect(
      Money.sum(plan.installments.map((i) => i.totalAmount)).toDecimalString(),
    ).toBe("5000000.00");
  });

  it("rejects mismatched loan type/scheme, invalid totals, and invalid status transitions", () => {
    // CREDIT_CARD with FIXED scheme
    expect(() =>
      buildLoanCreationPlan({
        type: "CREDIT_CARD",
        paymentScheme: "FIXED",
        accountId: "cc_1",
        principalAmount: Money.fromString("1000000.00"),
        totalPayable: null,
        tenorMonth: 3,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    // BANK_LOAN with CC_FULL scheme
    expect(() =>
      buildLoanCreationPlan({
        type: "BANK_LOAN",
        paymentScheme: "CC_FULL",
        accountId: "cc_1",
        principalAmount: Money.fromString("1000000.00"),
        totalPayable: null,
        tenorMonth: 1,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    // CC_INSTALLMENT missing accountId
    expect(() =>
      buildLoanCreationPlan({
        type: "CREDIT_CARD",
        paymentScheme: "CC_INSTALLMENT",
        accountId: null,
        principalAmount: Money.fromString("1000000.00"),
        totalPayable: null,
        tenorMonth: 3,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    // totalPayable < principalAmount
    expect(() =>
      buildLoanCreationPlan({
        type: "BANK_LOAN",
        paymentScheme: "FIXED",
        accountId: null,
        principalAmount: Money.fromString("5000000.00"),
        totalPayable: Money.fromString("4500000.00"),
        tenorMonth: 6,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    // CC_FULL with tenorMonth != 1
    expect(() =>
      buildLoanCreationPlan({
        type: "CREDIT_CARD",
        paymentScheme: "CC_FULL",
        accountId: "cc_1",
        principalAmount: Money.fromString("1000000.00"),
        totalPayable: null,
        tenorMonth: 3,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    // Status transition: cannot mark PAID_OFF while UNPAID installments remain
    const activeLoan = makeLoanWithInstallments();
    expect(() =>
      validateLoanUpdateRules({
        existing: activeLoan,
        status: "PAID_OFF",
      }),
    ).toThrow(ValidationError);

    // Allowed when all installments are PAID
    const paidOffEligibleLoan = makeLoanWithInstallments({
      installments: [
        {
          ...activeLoan.installments[0]!,
          status: "PAID",
          paidAt: new Date("2026-02-09T00:00:00.000Z"),
        },
      ],
    });
    expect(() =>
      validateLoanUpdateRules({
        existing: paidOffEligibleLoan,
        status: "PAID_OFF",
      }),
    ).not.toThrow();
  });
});

describe("Debt Use Cases (unit)", () => {
  it("enforces debt menu access and credit card availableLimit deduction inside atomic transaction", async () => {
    const ccAccount = makeCreditCardAccount({
      availableLimit: Money.fromString("15000000.00"),
    });
    const updatedCcAccount = makeCreditCardAccount({
      availableLimit: Money.fromString("10000000.00"),
    });
    const createdLoan = makeLoanWithInstallments({
      type: "CREDIT_CARD",
      paymentScheme: "CC_INSTALLMENT",
      accountId: "cc_1",
      principalAmount: Money.fromString("5000000.00"),
      totalPayable: Money.fromString("5000000.00"),
      remainingPrincipal: Money.fromString("5000000.00"),
      tenorMonth: 5,
      installmentAmount: Money.fromString("1000000.00"),
    });

    const uow: LoanUnitOfWork = {
      findAccountById: vi.fn().mockResolvedValue(ccAccount),
      findCategoryById: vi.fn().mockResolvedValue(makeCategory()),
      deductCreditCardAvailableLimit: vi
        .fn()
        .mockResolvedValue(updatedCcAccount),
      createLoanWithInstallments: vi.fn().mockResolvedValue(createdLoan),
    };

    const repo: LoanRepository = {
      list: vi.fn(),
      findByIdWithInstallments: vi.fn().mockResolvedValue(createdLoan),
      findAccountById: vi.fn().mockResolvedValue(ccAccount),
      findCategoryById: vi.fn().mockResolvedValue(makeCategory()),
      update: vi.fn(),
      runInTransaction: vi.fn(async (fn) => fn(uow)),
    };

    const createUseCase = new CreateLoanUseCase(repo);

    // 1. Member without "debt" menu is forbidden
    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
    });
    await expect(
      createUseCase.execute(childCtx, {
        name: "Laptop Installment",
        type: "CREDIT_CARD",
        paymentScheme: "CC_INSTALLMENT",
        accountId: "cc_1",
        categoryId: "cat_bills",
        principalAmount: Money.fromString("5000000.00"),
        totalPayable: null,
        tenorMonth: 5,
        installmentAmount: null,
        interestRate: null,
        dueDay: 10,
        dueDate: null,
        startDate: new Date("2026-01-10T00:00:00.000Z"),
      }),
    ).rejects.toThrow(ForbiddenError);

    // 2. Rejects when principalAmount exceeds availableLimit
    await expect(
      createUseCase.execute(makeContext(), {
        name: "Too Expensive",
        type: "CREDIT_CARD",
        paymentScheme: "CC_FULL",
        accountId: "cc_1",
        categoryId: null,
        principalAmount: Money.fromString("18000000.00"),
        totalPayable: null,
        tenorMonth: 1,
        installmentAmount: null,
        interestRate: null,
        dueDay: null,
        dueDate: null,
        startDate: new Date("2026-01-10T00:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_CREDIT_LIMIT" });
    expect(uow.deductCreditCardAvailableLimit).not.toHaveBeenCalled();

    // 3. Succeeds and returns updated accountAvailableLimit
    const result = await createUseCase.execute(makeContext(), {
      name: "Laptop Installment",
      type: "CREDIT_CARD",
      paymentScheme: "CC_INSTALLMENT",
      accountId: "cc_1",
      categoryId: "cat_bills",
      principalAmount: Money.fromString("5000000.00"),
      totalPayable: null,
      tenorMonth: 5,
      installmentAmount: null,
      interestRate: null,
      dueDay: 10,
      dueDate: null,
      startDate: new Date("2026-01-10T00:00:00.000Z"),
    });

    expect(uow.deductCreditCardAvailableLimit).toHaveBeenCalledWith(
      "hh_a",
      "cc_1",
      expect.objectContaining({
        toDecimalString: expect.any(Function),
      }),
    );
    expect(result.accountAvailableLimit).toBe("10000000.00");
  });

  it("blocks non-owner member from accessing a loan tied to another member's personal CC", async () => {
    const personalOwnerCc = makeCreditCardAccount({
      isShared: false,
      ownerMemberId: "owner_a",
    });
    const personalCcLoan = makeLoanWithInstallments({
      type: "CREDIT_CARD",
      paymentScheme: "CC_FULL",
      accountId: "cc_1",
    });

    const repo: LoanRepository = {
      list: vi.fn(),
      findByIdWithInstallments: vi.fn().mockResolvedValue(personalCcLoan),
      findAccountById: vi.fn().mockResolvedValue(personalOwnerCc),
      findCategoryById: vi.fn(),
      update: vi.fn(),
      runInTransaction: vi.fn(),
    };

    const restrictedMemberCtx = makeContext({
      memberId: "member_b",
      role: "MEMBER",
      allowedMenus: ["debt"],
      visibleMemberIds: ["member_b"],
    });

    await expect(
      new GetLoanUseCase(repo).execute(restrictedMemberCtx, "loan_1"),
    ).rejects.toMatchObject({ code: "ACCOUNT_VISIBILITY_DENIED" });

    await expect(
      new UpdateLoanUseCase(repo).execute(restrictedMemberCtx, "loan_1", {
        name: "Renamed",
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_VISIBILITY_DENIED" });
  });
});
