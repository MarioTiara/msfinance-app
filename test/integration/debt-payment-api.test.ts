import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  GET as budgetGet,
  PUT as budgetPut,
} from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as payInstallmentPost } from "@/app/api/v1/loans/[id]/installments/[installmentId]/pay/route";
import { GET as loanGet } from "@/app/api/v1/loans/[id]/route";
import { POST as loansCreatePost } from "@/app/api/v1/loans/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { DELETE as txDelete } from "@/app/api/v1/transactions/[id]/route";
import { POST as txCreatePost } from "@/app/api/v1/transactions/route";
import { PayLoanInstallmentUseCase } from "@/modules/debt/application/pay-loan-installment.usecase";
import { PrismaLedgerRepository } from "@/modules/ledger/infrastructure/prisma-ledger.repository";
import { ALL_MENUS } from "@/shared/auth/tenant-context";
import { prisma } from "@/shared/db/prisma";

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  token?: string,
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return new Request(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function authGet(url: string, token: string): Request {
  return new Request(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
}

async function registerOwner(
  householdName: string,
  email: string,
): Promise<{ accessToken: string; householdId: string; memberId: string }> {
  const res = await registerPost(
    jsonRequest("http://localhost/api/v1/auth/register", "POST", {
      householdName,
      name: "Owner",
      email,
      password: "Password123!",
    }),
  );
  expect(res.status).toBe(201);
  const body = await res.json();
  return {
    accessToken: body.data.accessToken,
    householdId: body.data.household.id,
    memberId: body.data.member.id,
  };
}

async function createAndLoginMember(
  ownerToken: string,
  input: {
    name: string;
    email: string;
    allowedMenus: string[];
    visibleMemberIds: string[];
  },
): Promise<{ id: string; accessToken: string }> {
  const createRes = await membersCreatePost(
    jsonRequest(
      "http://localhost/api/v1/members",
      "POST",
      {
        ...input,
        password: "Password123!",
      },
      ownerToken,
    ),
  );
  expect(createRes.status).toBe(201);
  const memberId: string = (await createRes.json()).data.id;

  const loginRes = await loginPost(
    jsonRequest("http://localhost/api/v1/auth/login", "POST", {
      email: input.email,
      password: "Password123!",
    }),
  );
  expect(loginRes.status).toBe(200);
  const accessToken: string = (await loginRes.json()).data.accessToken;

  return { id: memberId, accessToken };
}

describe("Debt Payment Transaction Integration API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("pays FIXED loan installments via /pay and /transactions, updates MonthlyBudget actuals, marks PAID_OFF, and rolls back on delete", async () => {
    const owner = await registerOwner("Debt Pay Home", "pay-owner@example.com");

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Main",
              type: "BANK",
              isShared: true,
              balance: "20000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const billsCategory = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Loan Bills" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Seed 2026-01 Monthly Budget so 2026-02 auto-carries over when debt payment occurs
    const seedBudgetRes = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-01",
        "PUT",
        {
          items: [
            {
              categoryId: billsCategory.id,
              plannedAmount: "5000000.00",
            },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );
    expect(seedBudgetRes.status).toBe(200);

    // Create 2-month FIXED loan: 6M principal, 6.6M total payable (3.3M per installment)
    const loanRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Car Loan",
          type: "BANK_LOAN",
          paymentScheme: "FIXED",
          categoryId: billsCategory.id,
          principalAmount: "6000000.00",
          totalPayable: "6600000.00",
          tenorMonth: 2,
          dueDay: 15,
          startDate: "2026-01-15T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(loanRes.status).toBe(201);
    const loan = (await loanRes.json()).data;
    const inst1 = loan.installments[0];
    const inst2 = loan.installments[1];

    // 1. Pay installment #1 via dedicated /api/v1/loans/[id]/installments/[installmentId]/pay
    const pay1Res = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${loan.id}/installments/${inst1.id}/pay`,
        "POST",
        {
          accountSourceId: bank.id,
          date: "2026-02-10T09:00:00.000Z",
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: loan.id, installmentId: inst1.id }) },
    );
    expect(pay1Res.status).toBe(201);
    const pay1 = (await pay1Res.json()).data;
    expect(pay1.installment.status).toBe("PAID");
    expect(pay1.installment.paidAt).toBe("2026-02-10T09:00:00.000Z");
    expect(pay1.loan.remainingPrincipal).toBe("3000000.00");
    expect(pay1.loan.status).toBe("ACTIVE");
    expect(pay1.transaction.type).toBe("DEBT_PAYMENT");
    expect(pay1.transaction.amount).toBe("3300000.00");
    expect(pay1.transaction.categoryId).toBe(billsCategory.id);
    expect(pay1.transaction.loanInstallmentId).toBe(inst1.id);

    // Bank balance deducted: 20M - 3.3M = 16.7M
    const bankAfter1 = await prisma.account.findUnique({
      where: { id: bank.id },
    });
    expect(bankAfter1?.balance.toFixed(2)).toBe("16700000.00");

    // MonthlyBudget for 2026-02 auto-carried over & reflects debt payment actuals
    const febBudget1 = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-02", owner.accessToken),
          { params: Promise.resolve({ periodYm: "2026-02" }) },
        )
      ).json()
    ).data;
    expect(febBudget1.sourcePeriodYm).toBe("2026-01");
    expect(febBudget1.items[0].actualAmount).toBe("3300000.00");
    expect(febBudget1.items[0].remainingBalance).toBe("1700000.00");
    expect(febBudget1.items[0].status).toBe("UNDERSPENDING");

    // Paying installment #1 again returns 409 Conflict
    const doublePayRes = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${loan.id}/installments/${inst1.id}/pay`,
        "POST",
        { accountSourceId: bank.id },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: loan.id, installmentId: inst1.id }) },
    );
    expect(doublePayRes.status).toBe(409);
    expect((await doublePayRes.json()).error.code).toBe(
      "INSTALLMENT_ALREADY_PAID",
    );

    // 2. Pay installment #2 via unified POST /api/v1/transactions (type: DEBT_PAYMENT)
    const pay2Res = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "DEBT_PAYMENT",
          loanInstallmentId: inst2.id,
          accountSourceId: bank.id,
          amount: "3300000.00",
          date: "2026-02-20T09:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(pay2Res.status).toBe(201);
    const pay2 = (await pay2Res.json()).data;
    expect(pay2.transaction.type).toBe("DEBT_PAYMENT");
    expect(pay2.transaction.categoryId).toBe(billsCategory.id);
    expect(pay2.debtPayment.installment.status).toBe("PAID");
    expect(pay2.debtPayment.loan.remainingPrincipal).toBe("0.00");
    expect(pay2.debtPayment.loan.status).toBe("PAID_OFF");

    // Bank balance: 16.7M - 3.3M = 13.4M
    const bankAfter2 = await prisma.account.findUnique({
      where: { id: bank.id },
    });
    expect(bankAfter2?.balance.toFixed(2)).toBe("13400000.00");

    // MonthlyBudget for 2026-02 now shows 6.6M actual (Overspending vs 5M plan)
    const febBudget2 = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-02", owner.accessToken),
          { params: Promise.resolve({ periodYm: "2026-02" }) },
        )
      ).json()
    ).data;
    expect(febBudget2.items[0].actualAmount).toBe("6600000.00");
    expect(febBudget2.items[0].status).toBe("OVERSPENDING");

    // 3. Delete installment #2's DEBT_PAYMENT transaction -> full atomic rollback
    const delRes = await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${pay2.transaction.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: pay2.transaction.id }) },
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()).data;
    expect(delBody.deleted).toBe(true);
    expect(delBody.reversedDeltas).toEqual([
      { accountId: bank.id, delta: "3300000.00" },
    ]);
    expect(delBody.reversedDebtPayment.loan.status).toBe("ACTIVE");
    expect(delBody.reversedDebtPayment.loan.remainingPrincipal).toBe(
      "3000000.00",
    );
    expect(delBody.reversedDebtPayment.installment.status).toBe("UNPAID");
    expect(delBody.reversedDebtPayment.installment.paidAt).toBeNull();

    // Verify DB consistency after delete rollback
    const bankAfterRollback = await prisma.account.findUnique({
      where: { id: bank.id },
    });
    expect(bankAfterRollback?.balance.toFixed(2)).toBe("16700000.00");

    const loanAfterRollback = (
      await (
        await loanGet(
          authGet(`http://localhost/api/v1/loans/${loan.id}`, owner.accessToken),
          { params: Promise.resolve({ id: loan.id }) },
        )
      ).json()
    ).data;
    expect(loanAfterRollback.status).toBe("ACTIVE");
    expect(loanAfterRollback.remainingPrincipal).toBe("3000000.00");
    expect(loanAfterRollback.installments[1].status).toBe("UNPAID");
    expect(loanAfterRollback.installments[1].paidAt).toBeNull();

    // MonthlyBudget for 2026-02 reverted back to 3.3M actual
    const febBudgetAfterRollback = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-02", owner.accessToken),
          { params: Promise.resolve({ periodYm: "2026-02" }) },
        )
      ).json()
    ).data;
    expect(febBudgetAfterRollback.items[0].actualAmount).toBe("3300000.00");
  });

  it("restores Credit Card available_limit on CC_FULL & CC_INSTALLMENT payment and re-deducts on delete rollback", async () => {
    const owner = await registerOwner("CC Pay Home", "cc-pay@example.com");

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Mandiri Main",
              type: "BANK",
              isShared: true,
              balance: "15000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const cc = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Visa",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // CC_INSTALLMENT: 3M / 3 months -> availableLimit = 7,000,000.00
    const ccInstLoan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "TV Installment",
              type: "CREDIT_CARD",
              paymentScheme: "CC_INSTALLMENT",
              accountId: cc.id,
              principalAmount: "3000000.00",
              tenorMonth: 3,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(ccInstLoan.accountAvailableLimit).toBe("7000000.00");

    // CC_FULL: 2M -> availableLimit = 5,000,000.00
    const ccFullLoan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Hotel Booking",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: cc.id,
              principalAmount: "2000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(ccFullLoan.accountAvailableLimit).toBe("5000000.00");

    // Rejects paying CC loan using the same CC account
    const sameAccountAttempt = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${ccFullLoan.id}/installments/${ccFullLoan.installments[0].id}/pay`,
        "POST",
        { accountSourceId: cc.id },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: ccFullLoan.id,
          installmentId: ccFullLoan.installments[0].id,
        }),
      },
    );
    expect(sameAccountAttempt.status).toBe(400);
    expect((await sameAccountAttempt.json()).error.code).toBe(
      "SAME_ACCOUNT_DEBT_PAYMENT",
    );

    // 1. Pay CC_FULL -> restores +2,000,000.00 -> availableLimit = 7,000,000.00, status = PAID_OFF
    const payFullRes = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${ccFullLoan.id}/installments/${ccFullLoan.installments[0].id}/pay`,
        "POST",
        {
          accountSourceId: bank.id,
          date: "2026-02-12T10:00:00.000Z",
        },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: ccFullLoan.id,
          installmentId: ccFullLoan.installments[0].id,
        }),
      },
    );
    expect(payFullRes.status).toBe(201);
    const payFull = (await payFullRes.json()).data;
    expect(payFull.loan.status).toBe("PAID_OFF");
    expect(payFull.loan.accountAvailableLimit).toBe("7000000.00");

    // 2. Pay 1st installment of CC_INSTALLMENT -> restores +1,000,000.00 -> availableLimit = 8,000,000.00
    const payInst1Res = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${ccInstLoan.id}/installments/${ccInstLoan.installments[0].id}/pay`,
        "POST",
        {
          accountSourceId: bank.id,
          date: "2026-02-15T10:00:00.000Z",
        },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: ccInstLoan.id,
          installmentId: ccInstLoan.installments[0].id,
        }),
      },
    );
    expect(payInst1Res.status).toBe(201);
    const payInst1 = (await payInst1Res.json()).data;
    expect(payInst1.loan.status).toBe("ACTIVE");
    expect(payInst1.loan.remainingPrincipal).toBe("2000000.00");
    expect(payInst1.loan.accountAvailableLimit).toBe("8000000.00");

    // Verify DB CC limit and Bank balance (15M - 2M - 1M = 12M)
    const dbCcBeforeDelete = await prisma.account.findUnique({
      where: { id: cc.id },
    });
    const dbBankBeforeDelete = await prisma.account.findUnique({
      where: { id: bank.id },
    });
    expect(dbCcBeforeDelete?.availableLimit?.toFixed(2)).toBe("8000000.00");
    expect(dbBankBeforeDelete?.balance.toFixed(2)).toBe("12000000.00");

    // 3. Delete CC_FULL payment transaction -> re-deducts 2M from availableLimit (8M -> 6M), restores bank (+2M -> 14M)
    const deleteFullPayRes = await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${payFull.transaction.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: payFull.transaction.id }) },
    );
    expect(deleteFullPayRes.status).toBe(200);
    const deleteBody = (await deleteFullPayRes.json()).data;
    expect(deleteBody.reversedDebtPayment.loan.status).toBe("ACTIVE");
    expect(deleteBody.reversedDebtPayment.loan.remainingPrincipal).toBe(
      "2000000.00",
    );
    expect(deleteBody.reversedDebtPayment.loan.accountAvailableLimit).toBe(
      "6000000.00",
    );

    const dbCcAfterDelete = await prisma.account.findUnique({
      where: { id: cc.id },
    });
    const dbBankAfterDelete = await prisma.account.findUnique({
      where: { id: bank.id },
    });
    expect(dbCcAfterDelete?.availableLimit?.toFixed(2)).toBe("6000000.00");
    expect(dbBankAfterDelete?.balance.toFixed(2)).toBe("14000000.00");
  });

  it("rolls back the entire prisma.$transaction atomically when a mid-payment step fails", async () => {
    const owner = await registerOwner(
      "Atomic Pay Home",
      "atomic-pay@example.com",
    );

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Atomic",
              type: "BANK",
              isShared: true,
              balance: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const cc = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Visa Atomic",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const ccLoan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Atomic CC Charge",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: cc.id,
              principalAmount: "4000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    const inst = ccLoan.installments[0];

    // Wrap PrismaLedgerRepository so applyAccountBalanceDeltas fails AFTER installment, loan, and CC limit were mutated
    const baseRepo = new PrismaLedgerRepository();
    const failingRepo: PrismaLedgerRepository = Object.create(baseRepo);
    failingRepo.runInTransaction = async (work) => {
      return baseRepo.runInTransaction(async (uow) => {
        const failingUow = {
          findAccountById: uow.findAccountById.bind(uow),
          findCategoryById: uow.findCategoryById.bind(uow),
          findDuplicateCategory: uow.findDuplicateCategory.bind(uow),
          createCategory: uow.createCategory.bind(uow),
          memberExistsInHousehold: uow.memberExistsInHousehold.bind(uow),
          findTransactionById: uow.findTransactionById.bind(uow),
          createTransaction: uow.createTransaction.bind(uow),
          updateTransaction: uow.updateTransaction.bind(uow),
          deleteTransaction: uow.deleteTransaction.bind(uow),
          ensureMonthlyBudgetForPeriod:
            uow.ensureMonthlyBudgetForPeriod.bind(uow),
          findLoanInstallmentWithLoan:
            uow.findLoanInstallmentWithLoan.bind(uow),
          markLoanInstallmentPaid: uow.markLoanInstallmentPaid.bind(uow),
          markLoanInstallmentUnpaid: uow.markLoanInstallmentUnpaid.bind(uow),
          updateLoanRemainingAndStatus:
            uow.updateLoanRemainingAndStatus.bind(uow),
          setCreditCardAvailableLimit:
            uow.setCreditCardAvailableLimit.bind(uow),
          findInvestmentByTransactionId:
            uow.findInvestmentByTransactionId.bind(uow),
          listInstrumentInvestments: uow.listInstrumentInvestments.bind(uow),
          requireActiveFinancialTarget:
            uow.requireActiveFinancialTarget.bind(uow),
          applyFinancialTargetDeltas: uow.applyFinancialTargetDeltas.bind(uow),
          resolveAndValidateEventBudgetLink:
            uow.resolveAndValidateEventBudgetLink.bind(uow),
          applyAccountBalanceDeltas: vi
            .fn()
            .mockRejectedValue(new Error("Simulated balance update crash")),
        };
        return work(failingUow);
      });
    };

    const useCase = new PayLoanInstallmentUseCase(failingRepo);

    await expect(
      useCase.execute(
        {
          householdId: owner.householdId,
          memberId: owner.memberId,
          role: "OWNER",
          allowedMenus: [...ALL_MENUS],
          visibleMemberIds: [owner.memberId],
          isCategoryRestricted: false,
          allowedCategoryIds: [],
        },
        ccLoan.id,
        inst.id,
        {
          accountSourceId: bank.id,
          amount: null,
          date: new Date("2026-02-15T00:00:00.000Z"),
          note: null,
        },
      ),
    ).rejects.toThrow("Simulated balance update crash");

    // Verify 100% rollback across all tables
    const dbInst = await prisma.loanInstallment.findUnique({
      where: { id: inst.id },
    });
    const dbLoan = await prisma.loan.findUnique({ where: { id: ccLoan.id } });
    const dbCc = await prisma.account.findUnique({ where: { id: cc.id } });
    const dbBank = await prisma.account.findUnique({ where: { id: bank.id } });
    const txCount = await prisma.transaction.count({
      where: { householdId: owner.householdId },
    });

    expect(dbInst?.status).toBe("UNPAID");
    expect(dbInst?.paidAt).toBeNull();
    expect(dbLoan?.status).toBe("ACTIVE");
    expect(dbLoan?.remainingPrincipal.toFixed(2)).toBe("4000000.00");
    expect(dbCc?.availableLimit?.toFixed(2)).toBe("6000000.00");
    expect(dbBank?.balance.toFixed(2)).toBe("10000000.00");
    expect(txCount).toBe(0);
  });

  it("enforces multi-tenant household_id isolation and granular RBAC on debt payment endpoints", async () => {
    const ownerA = await registerOwner("Household A", "a-pay@example.com");
    const ownerB = await registerOwner("Household B", "b-pay@example.com");

    const bankA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Bank A",
              type: "BANK",
              isShared: true,
              balance: "10000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const personalCcA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Owner A Personal CC",
              type: "CREDIT_CARD",
              isShared: false,
              ownerMemberId: ownerA.memberId,
              creditLimit: "10000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const personalLoanA = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Owner Personal Charge",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: personalCcA.id,
              principalAmount: "1000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const loanB = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Household B Loan",
              type: "BANK_LOAN",
              paymentScheme: "FIXED",
              principalAmount: "2000000.00",
              tenorMonth: 2,
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Cross-tenant isolation: Owner A cannot pay Household B's installment via /pay or /transactions
    const crossTenantPay = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${loanB.id}/installments/${loanB.installments[0].id}/pay`,
        "POST",
        { accountSourceId: bankA.id },
        ownerA.accessToken,
      ),
      {
        params: Promise.resolve({
          id: loanB.id,
          installmentId: loanB.installments[0].id,
        }),
      },
    );
    expect(crossTenantPay.status).toBe(404);

    const crossTenantTxPay = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "DEBT_PAYMENT",
          loanInstallmentId: loanB.installments[0].id,
          accountSourceId: bankA.id,
        },
        ownerA.accessToken,
      ),
    );
    expect(crossTenantTxPay.status).toBe(404);

    // 2. Member without "debt" menu cannot pay via /pay or /transactions
    const childNoDebt = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-pay@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    expect(
      (
        await payInstallmentPost(
          jsonRequest(
            `http://localhost/api/v1/loans/${personalLoanA.id}/installments/${personalLoanA.installments[0].id}/pay`,
            "POST",
            { accountSourceId: bankA.id },
            childNoDebt.accessToken,
          ),
          {
            params: Promise.resolve({
              id: personalLoanA.id,
              installmentId: personalLoanA.installments[0].id,
            }),
          },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await txCreatePost(
          jsonRequest(
            "http://localhost/api/v1/transactions",
            "POST",
            {
              type: "DEBT_PAYMENT",
              loanInstallmentId: personalLoanA.installments[0].id,
              accountSourceId: bankA.id,
            },
            childNoDebt.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    // 3. Member with "debt" menu still cannot pay a loan tied to Owner's personal CC
    const memberWithDebt = await createAndLoginMember(ownerA.accessToken, {
      name: "Relative",
      email: "relative-pay@example.com",
      allowedMenus: ["debt", "transactions"],
      visibleMemberIds: [],
    });

    const personalCcAttempt = await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${personalLoanA.id}/installments/${personalLoanA.installments[0].id}/pay`,
        "POST",
        { accountSourceId: bankA.id },
        memberWithDebt.accessToken,
      ),
      {
        params: Promise.resolve({
          id: personalLoanA.id,
          installmentId: personalLoanA.installments[0].id,
        }),
      },
    );
    expect(personalCcAttempt.status).toBe(403);
    expect((await personalCcAttempt.json()).error.code).toBe(
      "ACCOUNT_VISIBILITY_DENIED",
    );
  });
});
