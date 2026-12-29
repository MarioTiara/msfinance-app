import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { PUT as budgetPut } from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { GET as savingsSummaryGet } from "@/app/api/v1/savings/summary/route";
import { POST as transactionsCreatePost } from "@/app/api/v1/transactions/route";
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
  name: string,
  email: string,
): Promise<{ accessToken: string; householdId: string; memberId: string }> {
  const res = await registerPost(
    jsonRequest("http://localhost/api/v1/auth/register", "POST", {
      householdName,
      name,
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

async function createAccount(
  token: string,
  body: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const res = await accountsCreatePost(
    jsonRequest("http://localhost/api/v1/accounts", "POST", body, token),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data;
}

async function createCategory(
  token: string,
  body: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const res = await categoriesCreatePost(
    jsonRequest("http://localhost/api/v1/categories", "POST", body, token),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data;
}

describe("Savings, Emergency Fund & Sinking Funds Summary API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("computes pocket inflows (Debit), withdrawals (Credit), monthly Net Cashflow, running balances, and sinking fund reserves", async () => {
    const owner = await registerOwner(
      "Savings Home",
      "Mario",
      "mario@example.com",
    );

    // Regular checking account (should NOT be listed as a savings pocket)
    const checking = await createAccount(owner.accessToken, {
      name: "BCA Checking",
      type: "BANK",
      isEmergencyFund: false,
      balance: "20000000.00",
    });

    // Emergency Fund BANK account (included because isEmergencyFund=true)
    const emergencyFund = await createAccount(owner.accessToken, {
      name: "Dana Darurat",
      type: "BANK",
      isEmergencyFund: true,
      balance: "5000000.00",
    });

    // Goal Pocket account (included because type=POCKET)
    const houseDp = await createAccount(owner.accessToken, {
      name: "DP Rumah",
      type: "POCKET",
      isEmergencyFund: false,
      balance: "1000000.00",
    });

    // Sinking Fund Category: Vehicle Tax
    const occMain = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Occasional Expense",
    });
    const vehicleTax = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: occMain.id,
      name: "Vehicle Tax",
      isSinkingFund: true,
    });
    const medical = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: occMain.id,
      name: "Medical Emergency",
      isSinkingFund: false,
    });

    // Monthly budget allocations for Vehicle Tax Sinking Fund (300k/month in Jan & Feb)
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-01",
        "PUT",
        { items: [{ categoryId: vehicleTax.id, plannedAmount: "300000.00" }] },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-02",
        "PUT",
        { items: [{ categoryId: vehicleTax.id, plannedAmount: "300000.00" }] },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-02" }) },
    );

    // 2026-01 pocket transactions:
    // 1. Internal saving 2,000,000 Checking -> Emergency Fund (balance: 5M -> 7M)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-05T09:00:00.000Z",
          type: "SAVING",
          amount: "2000000.00",
          accountSourceId: checking.id,
          accountDestId: emergencyFund.id,
          note: "Jan emergency fund",
        },
        owner.accessToken,
      ),
    );
    // 2. Withdrawal (EXPENSE) 500,000 from Emergency Fund (balance: 7M -> 6.5M)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-18T14:00:00.000Z",
          type: "EXPENSE",
          amount: "500000.00",
          accountSourceId: emergencyFund.id,
          categoryId: medical.id,
          note: "ER visit",
        },
        owner.accessToken,
      ),
    );
    // 3. External saving 1,500,000 direct into House DP pocket (balance: 1M -> 2.5M)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-22T10:00:00.000Z",
          type: "SAVING",
          amount: "1500000.00",
          accountSourceId: null,
          accountDestId: houseDp.id,
          note: "Bonus to House DP",
        },
        owner.accessToken,
      ),
    );

    // 2026-02 pocket & sinking fund transactions:
    // 4. Internal saving 1,000,000 Checking -> Emergency Fund (balance: 6.5M -> 7.5M)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-02-02T09:00:00.000Z",
          type: "SAVING",
          amount: "1000000.00",
          accountSourceId: checking.id,
          accountDestId: emergencyFund.id,
          note: "Feb emergency fund",
        },
        owner.accessToken,
      ),
    );
    // 5. Transfer withdrawal 300,000 House DP -> Checking (balance: 2.5M -> 2.2M)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-02-10T11:00:00.000Z",
          type: "TRANSFER",
          amount: "300000.00",
          accountSourceId: houseDp.id,
          accountDestId: checking.id,
          note: "Appraisal fee withdrawal",
        },
        owner.accessToken,
      ),
    );
    // 6. Periodic expense 450,000 on Vehicle Tax sinking fund category
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-02-15T10:00:00.000Z",
          type: "EXPENSE",
          amount: "450000.00",
          accountSourceId: checking.id,
          categoryId: vehicleTax.id,
          note: "Annual STNK renewal",
        },
        owner.accessToken,
      ),
    );

    // Verify 2026-01 summary
    const janRes = await savingsSummaryGet(
      authGet(
        "http://localhost/api/v1/savings/summary?periodYm=2026-01",
        owner.accessToken,
      ),
    );
    expect(janRes.status).toBe(200);
    const jan = (await janRes.json()).data;

    expect(jan.pockets).toHaveLength(2);
    expect(jan.pockets.map((p: { accountId: string }) => p.accountId)).not.toContain(
      checking.id,
    );

    const janEf = jan.pockets.find(
      (p: { accountId: string }) => p.accountId === emergencyFund.id,
    );
    expect(janEf.openingBalance).toBe("5000000.00");
    expect(janEf.periodInflow).toBe("2000000.00");
    expect(janEf.periodWithdrawal).toBe("500000.00");
    expect(janEf.periodNetCashflow).toBe("1500000.00");
    expect(janEf.closingBalance).toBe("6500000.00");
    expect(janEf.currentBalance).toBe("7500000.00");
    expect(janEf.entries).toHaveLength(2);
    expect(janEf.entries[0].direction).toBe("DEBIT");
    expect(janEf.entries[0].runningBalance).toBe("7000000.00");
    expect(janEf.entries[1].direction).toBe("CREDIT");
    expect(janEf.entries[1].runningBalance).toBe("6500000.00");

    expect(jan.totals.totalEmergencyFundBalance).toBe("6500000.00");
    expect(jan.totals.totalNonEmergencyPocketsBalance).toBe("2500000.00");
    expect(jan.totals.totalPocketsBalance).toBe("9000000.00");
    expect(jan.totals.periodInflow).toBe("3500000.00");
    expect(jan.totals.periodWithdrawal).toBe("500000.00");
    expect(jan.totals.periodNetCashflow).toBe("3000000.00");

    // Verify 2026-02 summary (including Sinking Fund reserve balance)
    const febRes = await savingsSummaryGet(
      authGet(
        "http://localhost/api/v1/savings/summary?periodYm=2026-02",
        owner.accessToken,
      ),
    );
    expect(febRes.status).toBe(200);
    const feb = (await febRes.json()).data;

    const febEf = feb.pockets.find(
      (p: { accountId: string }) => p.accountId === emergencyFund.id,
    );
    expect(febEf.openingBalance).toBe("6500000.00");
    expect(febEf.closingBalance).toBe("7500000.00");
    expect(febEf.periodNetCashflow).toBe("1000000.00");

    const febDp = feb.pockets.find(
      (p: { accountId: string }) => p.accountId === houseDp.id,
    );
    expect(febDp.openingBalance).toBe("2500000.00");
    expect(febDp.periodInflow).toBe("0.00");
    expect(febDp.periodWithdrawal).toBe("300000.00");
    expect(febDp.periodNetCashflow).toBe("-300000.00");
    expect(febDp.closingBalance).toBe("2200000.00");

    expect(feb.totals.totalPocketsBalance).toBe("9700000.00");
    expect(feb.totals.periodNetCashflow).toBe("700000.00");

    // Sinking fund summary: 300k (Jan) + 300k (Feb) = 600k allocated, 450k spent -> 150k running balance
    expect(feb.sinkingFunds).toHaveLength(1);
    expect(feb.sinkingFunds[0].categoryId).toBe(vehicleTax.id);
    expect(feb.sinkingFunds[0].totalAllocated).toBe("600000.00");
    expect(feb.sinkingFunds[0].totalSpent).toBe("450000.00");
    expect(feb.sinkingFunds[0].runningBalance).toBe("150000.00");
    expect(feb.sinkingFunds[0].periodNetCashflow).toBe("-150000.00");
    expect(feb.totals.totalSinkingFundBalance).toBe("150000.00");
  });

  it("enforces menu access, shared/personal pocket visibility, and cross-tenant isolation", async () => {
    const ownerA = await registerOwner("Family A", "Owner A", "a@example.com");
    const ownerB = await registerOwner("Family B", "Owner B", "b@example.com");

    // Shared pocket + Owner A private pocket
    const sharedPocketA = await createAccount(ownerA.accessToken, {
      name: "Shared Vacation Pocket",
      type: "POCKET",
      isShared: true,
      balance: "3000000.00",
    });
    const privatePocketA = await createAccount(ownerA.accessToken, {
      name: "Owner Secret Pocket",
      type: "POCKET",
      isShared: false,
      ownerMemberId: ownerA.memberId,
      balance: "9000000.00",
    });

    // Member A1 without "budgets" menu
    await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "NoBudget",
          email: "nobudget@example.com",
          password: "Password123!",
          allowedMenus: ["transactions"],
          visibleMemberIds: [],
        },
        ownerA.accessToken,
      ),
    );
    const noBudgetToken: string = (
      await (
        await loginPost(
          jsonRequest("http://localhost/api/v1/auth/login", "POST", {
            email: "nobudget@example.com",
            password: "Password123!",
          }),
        )
      ).json()
    ).data.accessToken;

    const deniedRes = await savingsSummaryGet(
      authGet("http://localhost/api/v1/savings/summary", noBudgetToken),
    );
    expect(deniedRes.status).toBe(403);
    expect((await deniedRes.json()).error.code).toBe("MENU_ACCESS_DENIED");

    // Member A2 with "budgets" menu and visibleMemberIds = self only
    await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "MemberA2",
          email: "membera2@example.com",
          password: "Password123!",
          allowedMenus: ["budgets"],
          visibleMemberIds: [],
        },
        ownerA.accessToken,
      ),
    );
    const memberA2Token: string = (
      await (
        await loginPost(
          jsonRequest("http://localhost/api/v1/auth/login", "POST", {
            email: "membera2@example.com",
            password: "Password123!",
          }),
        )
      ).json()
    ).data.accessToken;

    const memberRes = await savingsSummaryGet(
      authGet("http://localhost/api/v1/savings/summary", memberA2Token),
    );
    expect(memberRes.status).toBe(200);
    const memberData = (await memberRes.json()).data;
    expect(
      memberData.pockets.map((p: { accountId: string }) => p.accountId),
    ).toEqual([sharedPocketA.id]);
    expect(
      memberData.pockets.map((p: { accountId: string }) => p.accountId),
    ).not.toContain(privatePocketA.id);
    expect(memberData.totals.totalPocketsBalance).toBe("3000000.00");

    // Household B sees zero pockets & zero balances (strict tenant isolation)
    const ownerBRes = await savingsSummaryGet(
      authGet("http://localhost/api/v1/savings/summary", ownerB.accessToken),
    );
    expect(ownerBRes.status).toBe(200);
    const ownerBData = (await ownerBRes.json()).data;
    expect(ownerBData.pockets).toEqual([]);
    expect(ownerBData.sinkingFunds).toEqual([]);
    expect(ownerBData.totals.totalPocketsBalance).toBe("0.00");
  });
});
