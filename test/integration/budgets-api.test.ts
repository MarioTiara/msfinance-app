import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  DELETE as budgetItemsDelete,
  POST as budgetItemsPost,
} from "@/app/api/v1/budgets/[periodYm]/items/route";
import {
  GET as budgetGet,
  PUT as budgetPut,
} from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoryArchivePost } from "@/app/api/v1/categories/[id]/archive/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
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
  const id: string = (await createRes.json()).data.id;

  const loginRes = await loginPost(
    jsonRequest("http://localhost/api/v1/auth/login", "POST", {
      email: input.email,
      password: "Password123!",
    }),
  );
  expect(loginRes.status).toBe(200);
  const accessToken: string = (await loginRes.json()).data.accessToken;
  return { id, accessToken };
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

describe("Versioned Monthly Budget & Auto-Carryover API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("handles first-month budget setup, per-member realization, status badges, and unbudgeted expenses", async () => {
    const owner = await registerOwner(
      "Budget Home",
      "Mario",
      "mario@example.com",
    );
    const spouse = await createAndLoginMember(owner.accessToken, {
      name: "Sinta",
      email: "sinta@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [owner.memberId],
    });

    const walletRes = await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Family Bank",
          type: "BANK",
          isShared: true,
          balance: "20000000.00",
        },
        owner.accessToken,
      ),
    );
    const walletId: string = (await walletRes.json()).data.id;

    const needs = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Needs",
    });
    const groceries = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Groceries",
    });
    const transport = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Transportation",
    });
    const gym = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Gym",
    });
    const coffee = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Coffee",
    });

    // First-month setup: 2026-01
    const putRes = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-01",
        "PUT",
        {
          items: [
            { categoryId: groceries.id, plannedAmount: "2000000.00" },
            { categoryId: transport.id, plannedAmount: "1000000.00" },
            { categoryId: gym.id, plannedAmount: "500000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );
    expect(putRes.status).toBe(200);
    const initialBudget = (await putRes.json()).data;
    expect(initialBudget.isAutoCarriedOver).toBe(false);
    expect(initialBudget.totals.totalPlanned).toBe("3500000.00");

    // Log expenses in 2026-01 across Owner & Spouse
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-05T10:00:00.000Z",
          type: "EXPENSE",
          amount: "1200000.00",
          accountSourceId: walletId,
          categoryId: groceries.id,
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-12T10:00:00.000Z",
          type: "EXPENSE",
          amount: "300000.00",
          accountSourceId: walletId,
          categoryId: groceries.id,
        },
        spouse.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-14T10:00:00.000Z",
          type: "EXPENSE",
          amount: "1150000.00",
          accountSourceId: walletId,
          categoryId: transport.id,
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-15T10:00:00.000Z",
          type: "EXPENSE",
          amount: "500000.00",
          accountSourceId: walletId,
          categoryId: gym.id,
        },
        owner.accessToken,
      ),
    );
    // Unbudgeted expense: Coffee
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-18T10:00:00.000Z",
          type: "EXPENSE",
          amount: "200000.00",
          accountSourceId: walletId,
          categoryId: coffee.id,
        },
        spouse.accessToken,
      ),
    );

    const getRes = await budgetGet(
      authGet("http://localhost/api/v1/budgets/2026-01", owner.accessToken),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()).data;

    const groceriesLine = data.items.find(
      (i: { categoryId: string }) => i.categoryId === groceries.id,
    );
    expect(groceriesLine.actualAmount).toBe("1500000.00");
    expect(groceriesLine.remainingBalance).toBe("500000.00");
    expect(groceriesLine.status).toBe("UNDERSPENDING");
    expect(groceriesLine.memberBreakdown).toEqual([
      { memberId: owner.memberId, memberName: "Mario", amount: "1200000.00" },
      { memberId: spouse.id, memberName: "Sinta", amount: "300000.00" },
    ]);

    const transportLine = data.items.find(
      (i: { categoryId: string }) => i.categoryId === transport.id,
    );
    expect(transportLine.actualAmount).toBe("1150000.00");
    expect(transportLine.remainingBalance).toBe("-150000.00");
    expect(transportLine.status).toBe("OVERSPENDING");

    const gymLine = data.items.find(
      (i: { categoryId: string }) => i.categoryId === gym.id,
    );
    expect(gymLine.actualAmount).toBe("500000.00");
    expect(gymLine.remainingBalance).toBe("0.00");
    expect(gymLine.status).toBe("ON_TRACK");

    // Unbudgeted expense surfaced cleanly
    expect(data.unbudgetedExpenses).toHaveLength(1);
    expect(data.unbudgetedExpenses[0].categoryId).toBe(coffee.id);
    expect(data.unbudgetedExpenses[0].plannedAmount).toBe("0.00");
    expect(data.unbudgetedExpenses[0].actualAmount).toBe("200000.00");
    expect(data.unbudgetedExpenses[0].remainingBalance).toBe("-200000.00");
    expect(data.unbudgetedExpenses[0].status).toBe("OVERSPENDING");

    // Totals: Plan 3.5M, Actual 3.35M (3.15M budgeted + 200k unbudgeted), Remaining 150k
    expect(data.totals.totalPlanned).toBe("3500000.00");
    expect(data.totals.totalBudgetedActual).toBe("3150000.00");
    expect(data.totals.totalUnbudgetedActual).toBe("200000.00");
    expect(data.totals.totalActual).toBe("3350000.00");
    expect(data.totals.remainingBalance).toBe("150000.00");
    expect(data.totals.status).toBe("UNDERSPENDING");
  });

  it("executes Auto-Carryover lazily (excluding soft-archived categories) without altering historical months", async () => {
    const owner = await registerOwner(
      "Carryover Home",
      "Owner",
      "carry@example.com",
    );

    const walletId: string = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            { name: "Main Bank", type: "BANK", balance: "10000000.00" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data.id;

    const needs = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Needs",
    });
    const groceries = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Groceries",
    });
    const gym = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Gym",
    });
    const hobbies = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needs.id,
      name: "Hobbies",
    });

    // Set up 2026-01 with Groceries + Gym
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-01",
        "PUT",
        {
          items: [
            { categoryId: groceries.id, plannedAmount: "2000000.00" },
            { categoryId: gym.id, plannedAmount: "500000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );

    // Log a Gym expense in 2026-01, then Soft-Archive Gym
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-01-10T10:00:00.000Z",
          type: "EXPENSE",
          amount: "500000.00",
          accountSourceId: walletId,
          categoryId: gym.id,
        },
        owner.accessToken,
      ),
    );
    await categoryArchivePost(
      jsonRequest(
        `http://localhost/api/v1/categories/${gym.id}/archive`,
        "POST",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: gym.id }) },
    );

    // Log first expense in 2026-02 -> automatically triggers Auto-Carryover in DB!
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-02-01T08:00:00.000Z",
          type: "EXPENSE",
          amount: "250000.00",
          accountSourceId: walletId,
          categoryId: groceries.id,
        },
        owner.accessToken,
      ),
    );

    // Confirm 2026-02 budget was auto-created with sourcePeriodYm = 2026-01 and EXCLUDED archived Gym
    const febRes = await budgetGet(
      authGet("http://localhost/api/v1/budgets/2026-02", owner.accessToken),
      { params: Promise.resolve({ periodYm: "2026-02" }) },
    );
    expect(febRes.status).toBe(200);
    const febData = (await febRes.json()).data;
    expect(febData.sourcePeriodYm).toBe("2026-01");
    expect(febData.isAutoCarriedOver).toBe(true);
    expect(febData.autoCarryoverPrompt).toContain("2026-01");
    expect(febData.items).toHaveLength(1);
    expect(febData.items[0].categoryId).toBe(groceries.id);
    expect(febData.items[0].plannedAmount).toBe("2000000.00");
    expect(febData.items[0].actualAmount).toBe("250000.00");

    // Adjust 2026-02 items via /items endpoint (add Hobbies, update Groceries) without touching 2026-01
    const upsertItemsRes = await budgetItemsPost(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-02/items",
        "POST",
        {
          items: [
            { categoryId: groceries.id, plannedAmount: "2200000.00" },
            { categoryId: hobbies.id, plannedAmount: "300000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-02" }) },
    );
    expect(upsertItemsRes.status).toBe(200);
    const febUpdated = (await upsertItemsRes.json()).data;
    expect(febUpdated.items).toHaveLength(2);
    expect(febUpdated.totals.totalPlanned).toBe("2500000.00");

    // Remove Hobbies from 2026-02 via DELETE /items
    const removeRes = await budgetItemsDelete(
      jsonRequest(
        `http://localhost/api/v1/budgets/2026-02/items?categoryId=${hobbies.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-02" }) },
    );
    expect(removeRes.status).toBe(200);
    expect((await removeRes.json()).data.items).toHaveLength(1);

    // Historical 2026-01 remains 100% intact (still has Groceries 2M + Gym 500k with 500k actual)
    const janRes = await budgetGet(
      authGet("http://localhost/api/v1/budgets/2026-01", owner.accessToken),
      { params: Promise.resolve({ periodYm: "2026-01" }) },
    );
    const janData = (await janRes.json()).data;
    expect(janData.items).toHaveLength(2);
    const janGym = janData.items.find(
      (i: { categoryId: string }) => i.categoryId === gym.id,
    );
    expect(janGym.plannedAmount).toBe("500000.00");
    expect(janGym.actualAmount).toBe("500000.00");
    expect(janGym.categoryIsActive).toBe(false);
    expect(janGym.status).toBe("ON_TRACK");
  });

  it("enforces menu permissions, member visibility, and strict cross-tenant isolation on budgets", async () => {
    const ownerA = await registerOwner(
      "Family A",
      "Owner A",
      "owner-a@example.com",
    );
    const ownerB = await registerOwner(
      "Family B",
      "Owner B",
      "owner-b@example.com",
    );

    const restrictedMemberA = await createAndLoginMember(ownerA.accessToken, {
      name: "Child A",
      email: "child-a@example.com",
      allowedMenus: ["transactions"], // No "budgets" menu
      visibleMemberIds: [],
    });
    const scopedBudgetMemberA = await createAndLoginMember(ownerA.accessToken, {
      name: "Spouse A",
      email: "spouse-a@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [], // Can only view own transactions
    });

    const walletA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Shared A",
              type: "BANK",
              isShared: true,
              balance: "5000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;
    const catA = await createCategory(ownerA.accessToken, {
      type: "EXPENSE",
      name: "Groceries A",
    });

    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-03",
        "PUT",
        { items: [{ categoryId: catA.id, plannedAmount: "1000000.00" }] },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );

    // Owner A spends 400k, Spouse A spends 100k
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-03-05T10:00:00.000Z",
          type: "EXPENSE",
          amount: "400000.00",
          accountSourceId: walletA.id,
          categoryId: catA.id,
        },
        ownerA.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-03-06T10:00:00.000Z",
          type: "EXPENSE",
          amount: "100000.00",
          accountSourceId: walletA.id,
          categoryId: catA.id,
        },
        scopedBudgetMemberA.accessToken,
      ),
    );

    // Child without "budgets" menu is denied (403)
    const childAttempt = await budgetGet(
      authGet(
        "http://localhost/api/v1/budgets/2026-03",
        restrictedMemberA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );
    expect(childAttempt.status).toBe(403);
    expect((await childAttempt.json()).error.code).toBe("MENU_ACCESS_DENIED");

    // Spouse with visibleMemberIds = [spouseA] only sees Spouse A's 100k actual (not Owner A's 400k)
    const spouseBudgetRes = await budgetGet(
      authGet(
        "http://localhost/api/v1/budgets/2026-03",
        scopedBudgetMemberA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );
    expect(spouseBudgetRes.status).toBe(200);
    const spouseData = (await spouseBudgetRes.json()).data;
    expect(spouseData.totals.totalActual).toBe("100000.00");
    expect(spouseData.items[0].memberBreakdown).toHaveLength(1);
    expect(spouseData.items[0].memberBreakdown[0].memberId).toBe(
      scopedBudgetMemberA.id,
    );

    // Household B sees no budget for 2026-03 and cannot budget Household A's category
    const ownerBGet = await budgetGet(
      authGet("http://localhost/api/v1/budgets/2026-03", ownerB.accessToken),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );
    expect(ownerBGet.status).toBe(200);
    const ownerBData = (await ownerBGet.json()).data;
    expect(ownerBData.budgetId).toBeNull();
    expect(ownerBData.items).toEqual([]);

    const ownerBCrossCat = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-03",
        "PUT",
        { items: [{ categoryId: catA.id, plannedAmount: "500000.00" }] },
        ownerB.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );
    expect(ownerBCrossCat.status).toBe(400);
    expect((await ownerBCrossCat.json()).error.code).toBe("CATEGORY_NOT_FOUND");
  });
});
