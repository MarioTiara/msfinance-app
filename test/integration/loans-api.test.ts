import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as categoryArchivePost } from "@/app/api/v1/categories/[id]/archive/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import {
  GET as loanGet,
  PATCH as loanPatch,
} from "@/app/api/v1/loans/[id]/route";
import {
  GET as loansListGet,
  POST as loansCreatePost,
} from "@/app/api/v1/loans/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { CreateLoanUseCase } from "@/modules/debt/application/loan.usecases";
import { PrismaLoanRepository } from "@/modules/debt/infrastructure/prisma-loan.repository";
import { ALL_MENUS } from "@/shared/auth/tenant-context";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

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
    isCategoryRestricted?: boolean;
    allowedCategoryIds?: string[];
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

describe("Debt & Loan Engine — Loan Creation & Installment Auto-Generator API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("creates FIXED rate loan with exact Decimal installments and supports GET / PATCH", async () => {
    const owner = await registerOwner("Debt Home", "debt-owner@example.com");

    const billsCategory = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Loan Installments" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const salaryCategory = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "INCOME", incomeClass: "ACTIVE", name: "Salary" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Create FIXED loan with non-divisible tenor (10M principal, 11M total payable, 3 months)
    const createRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Motor Loan BCA",
          type: "BANK_LOAN",
          paymentScheme: "FIXED",
          categoryId: billsCategory.id,
          principalAmount: "10000000.00",
          totalPayable: "11000000.00",
          tenorMonth: 3,
          interestRate: "10.00",
          dueDay: 31,
          startDate: "2026-01-15T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).data;

    expect(created.name).toBe("Motor Loan BCA");
    expect(created.status).toBe("ACTIVE");
    expect(created.principalAmount).toBe("10000000.00");
    expect(created.totalPayable).toBe("11000000.00");
    expect(created.remainingPrincipal).toBe("10000000.00");
    expect(created.tenorMonth).toBe(3);
    expect(created.installmentAmount).toBe("3666666.67");
    expect(created.installments).toHaveLength(3);

    // Verify exact Decimal rounding on DB rows
    expect(
      created.installments.map((i: { principalAmount: string }) => i.principalAmount),
    ).toEqual(["3333333.33", "3333333.33", "3333333.34"]);
    expect(
      created.installments.map((i: { interestAmount: string }) => i.interestAmount),
    ).toEqual(["333333.33", "333333.33", "333333.34"]);
    expect(
      created.installments.map((i: { totalAmount: string }) => i.totalAmount),
    ).toEqual(["3666666.66", "3666666.66", "3666666.68"]);
    // Calendar clamping for dueDay = 31 (Feb 28, Mar 31, Apr 30)
    expect(
      created.installments.map((i: { dueDate: string }) => i.dueDate),
    ).toEqual([
      "2026-02-28T00:00:00.000Z",
      "2026-03-31T00:00:00.000Z",
      "2026-04-30T00:00:00.000Z",
    ]);

    // 2. GET /api/v1/loans returns progress summary
    const listRes = await loansListGet(
      authGet("http://localhost/api/v1/loans?type=BANK_LOAN", owner.accessToken),
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()).data;
    expect(listData).toHaveLength(1);
    expect(listData[0].totalInstallmentsCount).toBe(3);
    expect(listData[0].paidInstallmentsCount).toBe(0);
    expect(listData[0].unpaidInstallmentsCount).toBe(3);
    expect(listData[0].nextDueDate).toBe("2026-02-28T00:00:00.000Z");

    // 3. GET /api/v1/loans/[id] returns ordered installments
    const detailRes = await loanGet(
      authGet(
        `http://localhost/api/v1/loans/${created.id}`,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()).data;
    expect(detail.installments.map((i: { installmentNo: number }) => i.installmentNo)).toEqual([
      1, 2, 3,
    ]);

    // 4. PATCH /api/v1/loans/[id] updates metadata safely
    const patchRes = await loanPatch(
      jsonRequest(
        `http://localhost/api/v1/loans/${created.id}`,
        "PATCH",
        {
          name: "Honda Motor Loan",
          dueDay: 25,
          interestRate: "9.50",
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()).data;
    expect(patched.name).toBe("Honda Motor Loan");
    expect(patched.dueDay).toBe(25);
    expect(patched.interestRate).toBe("9.50");

    // Rejects marking PAID_OFF while UNPAID installments remain
    const invalidPaidOff = await loanPatch(
      jsonRequest(
        `http://localhost/api/v1/loans/${created.id}`,
        "PATCH",
        { status: "PAID_OFF" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(invalidPaidOff.status).toBe(400);
    expect((await invalidPaidOff.json()).error.code).toBe(
      "UNPAID_INSTALLMENTS_REMAIN",
    );

    // Rejects linking INCOME category on PATCH
    const invalidCategory = await loanPatch(
      jsonRequest(
        `http://localhost/api/v1/loans/${created.id}`,
        "PATCH",
        { categoryId: salaryCategory.id },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(invalidCategory.status).toBe(400);
    expect((await invalidCategory.json()).error.code).toBe(
      "CATEGORY_TYPE_MISMATCH",
    );

    // Rejects linking archived EXPENSE category
    await categoryArchivePost(
      jsonRequest(
        `http://localhost/api/v1/categories/${billsCategory.id}/archive`,
        "POST",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: billsCategory.id }) },
    );
    const archivedCatLoan = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Archived Cat Loan",
          type: "BANK_LOAN",
          paymentScheme: "FIXED",
          categoryId: billsCategory.id,
          principalAmount: "1000000.00",
          tenorMonth: 2,
        },
        owner.accessToken,
      ),
    );
    expect(archivedCatLoan.status).toBe(400);
    expect((await archivedCatLoan.json()).error.code).toBe("CATEGORY_ARCHIVED");
  });

  it("creates CC_FULL and CC_INSTALLMENT loans and atomically deducts Credit Card available_limit", async () => {
    const owner = await registerOwner("CC Home", "cc-owner@example.com");

    const ccAccount = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Mandiri Visa",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "20000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const bankAccount = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Main",
              type: "BANK",
              isShared: true,
              balance: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. CC_FULL: 1 installment + deducts 3,500,000.00 from 20,000,000.00 -> 16,500,000.00
    const ccFullRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Flight Tickets",
          type: "CREDIT_CARD",
          paymentScheme: "CC_FULL",
          accountId: ccAccount.id,
          principalAmount: "3500000.00",
          dueDate: "2026-02-20T00:00:00.000Z",
          startDate: "2026-01-25T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(ccFullRes.status).toBe(201);
    const ccFull = (await ccFullRes.json()).data;
    expect(ccFull.tenorMonth).toBe(1);
    expect(ccFull.installments).toHaveLength(1);
    expect(ccFull.installments[0].dueDate).toBe("2026-02-20T00:00:00.000Z");
    expect(ccFull.installments[0].principalAmount).toBe("3500000.00");
    expect(ccFull.installments[0].interestAmount).toBe("0.00");
    expect(ccFull.accountAvailableLimit).toBe("16500000.00");

    const dbCcAfterFull = await prisma.account.findUnique({
      where: { id: ccAccount.id },
    });
    expect(dbCcAfterFull?.availableLimit?.toFixed(2)).toBe("16500000.00");

    // 2. CC_INSTALLMENT: 6 installments of 10,000,000 / 6 + deducts 10,000,000 -> 6,500,000.00
    const ccInstRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "MacBook Pro 0%",
          type: "CREDIT_CARD",
          paymentScheme: "CC_INSTALLMENT",
          accountId: ccAccount.id,
          principalAmount: "10000000.00",
          tenorMonth: 6,
          dueDay: 15,
          startDate: "2026-01-15T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(ccInstRes.status).toBe(201);
    const ccInst = (await ccInstRes.json()).data;
    expect(ccInst.tenorMonth).toBe(6);
    expect(ccInst.installments).toHaveLength(6);
    expect(ccInst.accountAvailableLimit).toBe("6500000.00");

    const installmentSum = Money.sum(
      ccInst.installments.map((i: { totalAmount: string }) =>
        Money.fromString(i.totalAmount),
      ),
    );
    expect(installmentSum.toDecimalString()).toBe("10000000.00");

    const dbCcAfterInst = await prisma.account.findUnique({
      where: { id: ccAccount.id },
    });
    expect(dbCcAfterInst?.availableLimit?.toFixed(2)).toBe("6500000.00");

    // 3. Rejects CC loan exceeding remaining availableLimit (7M > 6.5M) without mutating DB
    const exceedRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Over Limit Purchase",
          type: "CREDIT_CARD",
          paymentScheme: "CC_FULL",
          accountId: ccAccount.id,
          principalAmount: "7000000.00",
        },
        owner.accessToken,
      ),
    );
    expect(exceedRes.status).toBe(400);
    expect((await exceedRes.json()).error.code).toBe(
      "INSUFFICIENT_CREDIT_LIMIT",
    );

    const dbCcAfterReject = await prisma.account.findUnique({
      where: { id: ccAccount.id },
    });
    expect(dbCcAfterReject?.availableLimit?.toFixed(2)).toBe("6500000.00");
    expect(
      await prisma.loan.count({ where: { householdId: owner.householdId } }),
    ).toBe(2);

    // 4. Rejects linking non-CREDIT_CARD account
    const wrongAccountRes = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Wrong Account Type",
          type: "CREDIT_CARD",
          paymentScheme: "CC_FULL",
          accountId: bankAccount.id,
          principalAmount: "1000000.00",
        },
        owner.accessToken,
      ),
    );
    expect(wrongAccountRes.status).toBe(400);
    expect((await wrongAccountRes.json()).error.code).toBe(
      "ACCOUNT_NOT_CREDIT_CARD",
    );
  });

  it("rolls back Credit Card available_limit deduction atomically when loan creation fails mid-transaction", async () => {
    const owner = await registerOwner("Rollback Home", "rollback@example.com");

    const ccAccount = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Rollback Visa",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Wrap PrismaLoanRepository to simulate a DB failure right after CC limit deduction
    const baseRepo = new PrismaLoanRepository();
    const failingRepo: PrismaLoanRepository = Object.create(baseRepo);
    failingRepo.runInTransaction = async (fn) => {
      return baseRepo.runInTransaction(async (uow) => {
        const failingUow = {
          ...uow,
          findAccountById: uow.findAccountById.bind(uow),
          findCategoryById: uow.findCategoryById.bind(uow),
          deductCreditCardAvailableLimit:
            uow.deductCreditCardAvailableLimit.bind(uow),
          createLoanWithInstallments: vi
            .fn()
            .mockRejectedValue(new Error("Simulated DB failure")),
        };
        return fn(failingUow);
      });
    };

    const useCase = new CreateLoanUseCase(failingRepo);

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
        {
          name: "Should Rollback",
          type: "CREDIT_CARD",
          paymentScheme: "CC_INSTALLMENT",
          accountId: ccAccount.id,
          categoryId: null,
          principalAmount: Money.fromString("4000000.00"),
          totalPayable: null,
          tenorMonth: 4,
          installmentAmount: null,
          interestRate: null,
          dueDay: 10,
          dueDate: null,
          startDate: new Date("2026-01-10T00:00:00.000Z"),
        },
      ),
    ).rejects.toThrow("Simulated DB failure");

    // Verify CC availableLimit was completely rolled back to 10,000,000.00
    const dbCc = await prisma.account.findUnique({ where: { id: ccAccount.id } });
    expect(dbCc?.availableLimit?.toFixed(2)).toBe("10000000.00");
    expect(
      await prisma.loan.count({ where: { householdId: owner.householdId } }),
    ).toBe(0);
  });

  it("enforces strict multi-tenant household_id isolation and granular RBAC", async () => {
    const ownerA = await registerOwner("Household A", "a-debt@example.com");
    const ownerB = await registerOwner("Household B", "b-debt@example.com");

    const catA = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Bills A" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const ccPersonalOwnerA = (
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
              creditLimit: "15000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const ccSharedA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Shared CC A",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "15000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const ccB = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Household B CC",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "15000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    const loanPersonalA = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Personal CC Loan",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: ccPersonalOwnerA.id,
              categoryId: catA.id,
              principalAmount: "1000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const loanSharedA = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Shared CC Loan",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: ccSharedA.id,
              categoryId: catA.id,
              principalAmount: "2000000.00",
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
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: ccB.id,
              principalAmount: "3000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Multi-tenant isolation: Owner A cannot read, patch, or use Household B's loan/CC
    expect(
      (
        await loanGet(
          authGet(`http://localhost/api/v1/loans/${loanB.id}`, ownerA.accessToken),
          { params: Promise.resolve({ id: loanB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await loanPatch(
          jsonRequest(
            `http://localhost/api/v1/loans/${loanB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: loanB.id }) },
        )
      ).status,
    ).toBe(404);

    const crossTenantCcAttempt = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Cross-Tenant CC",
          type: "CREDIT_CARD",
          paymentScheme: "CC_FULL",
          accountId: ccB.id,
          principalAmount: "500000.00",
        },
        ownerA.accessToken,
      ),
    );
    expect(crossTenantCcAttempt.status).toBe(400);
    expect((await crossTenantCcAttempt.json()).error.code).toBe(
      "CREDIT_CARD_ACCOUNT_NOT_FOUND",
    );

    // 2. RBAC: Member without "debt" menu gets 403
    const childNoDebt = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-debt@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    const noMenuRes = await loansListGet(
      authGet("http://localhost/api/v1/loans", childNoDebt.accessToken),
    );
    expect(noMenuRes.status).toBe(403);
    expect((await noMenuRes.json()).error.code).toBe("MENU_ACCESS_DENIED");

    // 3. RBAC: Member with "debt" menu but without ownerA visibility sees Shared CC loan, NOT Owner's personal CC loan
    const memberWithDebt = await createAndLoginMember(ownerA.accessToken, {
      name: "Relative",
      email: "relative-debt@example.com",
      allowedMenus: ["debt"],
      visibleMemberIds: [],
    });

    const memberLoans = (
      await (
        await loansListGet(
          authGet("http://localhost/api/v1/loans", memberWithDebt.accessToken),
        )
      ).json()
    ).data;
    expect(memberLoans.map((l: { id: string }) => l.id)).toEqual([
      loanSharedA.id,
    ]);

    const directPersonalGet = await loanGet(
      authGet(
        `http://localhost/api/v1/loans/${loanPersonalA.id}`,
        memberWithDebt.accessToken,
      ),
      { params: Promise.resolve({ id: loanPersonalA.id }) },
    );
    expect(directPersonalGet.status).toBe(403);
    expect((await directPersonalGet.json()).error.code).toBe(
      "ACCOUNT_VISIBILITY_DENIED",
    );
  });
});
