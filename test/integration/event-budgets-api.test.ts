import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  GET as budgetGet,
  PUT as budgetPut,
} from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import {
  DELETE as eventBudgetDelete,
  GET as eventBudgetGet,
  PATCH as eventBudgetPatch,
} from "@/app/api/v1/event-budgets/[id]/route";
import {
  GET as eventBudgetsListGet,
  POST as eventBudgetsCreatePost,
} from "@/app/api/v1/event-budgets/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import {
  DELETE as txDelete,
  PATCH as txPatch,
} from "@/app/api/v1/transactions/[id]/route";
import {
  GET as txListGet,
  POST as txCreatePost,
} from "@/app/api/v1/transactions/route";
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

describe("Event / Project Budgets (RAB) & Monthly Budget Isolation API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("tracks RAB Planned vs Actual realization across ledger create/edit/delete and supports full Event Budget CRUD", async () => {
    const owner = await registerOwner("RAB Home", "rab-owner@example.com");

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "THR Account",
              type: "BANK",
              isShared: true,
              balance: "20000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Create Event Budget (RAB) with 3 line items (total planned: 9,000,000.00)
    const createRes = await eventBudgetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/event-budgets",
        "POST",
        {
          name: "Lebaran 2026",
          fundingSourceNote: "THR Bonus + Sinking Fund",
          startDate: "2026-03-15T00:00:00.000Z",
          endDate: "2026-04-10T00:00:00.000Z",
          items: [
            { itemName: "Mudik Tickets", plannedAmount: "5000000.00" },
            { itemName: "THR Family", plannedAmount: "3000000.00" },
            { itemName: "Hampers", plannedAmount: "1000000.00" },
          ],
        },
        owner.accessToken,
      ),
    );
    expect(createRes.status).toBe(201);
    const rab = (await createRes.json()).data;
    expect(rab.name).toBe("Lebaran 2026");
    expect(rab.fundingSourceNote).toBe("THR Bonus + Sinking Fund");
    expect(rab.totals.totalPlanned).toBe("9000000.00");
    expect(rab.totals.totalActual).toBe("0.00");
    expect(rab.items).toHaveLength(3);

    const mudikItem = rab.items.find(
      (i: { itemName: string }) => i.itemName === "Mudik Tickets",
    );
    const thrItem = rab.items.find(
      (i: { itemName: string }) => i.itemName === "THR Family",
    );
    const hampersItem = rab.items.find(
      (i: { itemName: string }) => i.itemName === "Hampers",
    );

    // 2. Log EXPENSE linked via eventBudgetItemId (auto-resolves eventBudgetId)
    const tx1Res = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "4500000.00",
          accountSourceId: bank.id,
          eventBudgetItemId: mudikItem.itemId,
          date: "2026-03-20T09:00:00.000Z",
          note: "Train tickets",
        },
        owner.accessToken,
      ),
    );
    expect(tx1Res.status).toBe(201);
    const tx1 = (await tx1Res.json()).data.transaction;
    expect(tx1.eventBudgetId).toBe(rab.id);
    expect(tx1.eventBudgetItemId).toBe(mudikItem.itemId);

    // Log EXPENSE overspending THR Family (3.5M vs 3M)
    await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "3500000.00",
          accountSourceId: bank.id,
          eventBudgetId: rab.id,
          eventBudgetItemId: thrItem.itemId,
          date: "2026-03-22T09:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // Log unallocated RAB expense (eventBudgetId only, no item)
    const tx3Res = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "500000.00",
          accountSourceId: bank.id,
          eventBudgetId: rab.id,
          date: "2026-03-24T09:00:00.000Z",
          note: "Snacks & toll",
        },
        owner.accessToken,
      ),
    );
    expect(tx3Res.status).toBe(201);
    const tx3 = (await tx3Res.json()).data.transaction;

    // Wallet balance deducted by 4.5M + 3.5M + 0.5M = 8.5M -> 11.5M
    expect(
      (await prisma.account.findUnique({ where: { id: bank.id } }))?.balance.toFixed(2),
    ).toBe("11500000.00");

    // 3. GET /api/v1/event-budgets/[id] verifies Planned vs Actual realization
    const rabDetail1 = (
      await (
        await eventBudgetGet(
          authGet(`http://localhost/api/v1/event-budgets/${rab.id}`, owner.accessToken),
          { params: Promise.resolve({ id: rab.id }) },
        )
      ).json()
    ).data;

    expect(rabDetail1.totals.totalPlanned).toBe("9000000.00");
    expect(rabDetail1.totals.totalAllocatedActual).toBe("8000000.00");
    expect(rabDetail1.totals.totalUnallocatedActual).toBe("500000.00");
    expect(rabDetail1.totals.totalActual).toBe("8500000.00");
    expect(rabDetail1.totals.remainingBalance).toBe("500000.00");
    expect(rabDetail1.totals.status).toBe("UNDERSPENDING");
    expect(rabDetail1.totals.isIsolatedFromMonthlyBudget).toBe(true);

    const thrReal = rabDetail1.items.find(
      (i: { itemId: string }) => i.itemId === thrItem.itemId,
    );
    expect(thrReal.status).toBe("OVERSPENDING");
    expect(thrReal.remainingBalance).toBe("-500000.00");

    // Filter transactions by eventBudgetId
    const rabTxList = (
      await (
        await txListGet(
          authGet(
            `http://localhost/api/v1/transactions?eventBudgetId=${rab.id}`,
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(rabTxList).toHaveLength(3);

    // 4. PATCH transaction to assign unallocated tx3 -> Hampers line item
    const patchTxRes = await txPatch(
      jsonRequest(
        `http://localhost/api/v1/transactions/${tx3.id}`,
        "PATCH",
        { eventBudgetItemId: hampersItem.itemId },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: tx3.id }) },
    );
    expect(patchTxRes.status).toBe(200);

    const rabDetail2 = (
      await (
        await eventBudgetGet(
          authGet(`http://localhost/api/v1/event-budgets/${rab.id}`, owner.accessToken),
          { params: Promise.resolve({ id: rab.id }) },
        )
      ).json()
    ).data;
    expect(rabDetail2.unallocatedExpenses.actualAmount).toBe("0.00");
    expect(
      rabDetail2.items.find(
        (i: { itemId: string }) => i.itemId === hampersItem.itemId,
      ).actualAmount,
    ).toBe("500000.00");

    // 5. PATCH Event Budget: update item plannedAmount, add a new item, preserve existing links
    const patchRabRes = await eventBudgetPatch(
      jsonRequest(
        `http://localhost/api/v1/event-budgets/${rab.id}`,
        "PATCH",
        {
          items: [
            {
              id: mudikItem.itemId,
              itemName: "Mudik Tickets",
              plannedAmount: "4500000.00",
            },
            {
              id: thrItem.itemId,
              itemName: "THR Family",
              plannedAmount: "3500000.00",
            },
            {
              id: hampersItem.itemId,
              itemName: "Hampers",
              plannedAmount: "500000.00",
            },
            {
              itemName: "Hotel Stay",
              plannedAmount: "1500000.00",
            },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: rab.id }) },
    );
    expect(patchRabRes.status).toBe(200);
    const patchedRab = (await patchRabRes.json()).data;
    expect(patchedRab.items).toHaveLength(4);
    expect(patchedRab.totals.totalPlanned).toBe("10000000.00");
    expect(patchedRab.totals.totalActual).toBe("8500000.00");
    expect(
      patchedRab.items.find(
        (i: { itemId: string }) => i.itemId === mudikItem.itemId,
      ).status,
    ).toBe("ON_TRACK");

    // 6. Mark COMPLETED -> blocks linking new expenses (400 EVENT_BUDGET_NOT_ACTIVE)
    await eventBudgetPatch(
      jsonRequest(
        `http://localhost/api/v1/event-budgets/${rab.id}`,
        "PATCH",
        { status: "COMPLETED" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: rab.id }) },
    );

    const closedLinkAttempt = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "100000.00",
          accountSourceId: bank.id,
          eventBudgetId: rab.id,
        },
        owner.accessToken,
      ),
    );
    expect(closedLinkAttempt.status).toBe(400);
    expect((await closedLinkAttempt.json()).error.code).toBe(
      "EVENT_BUDGET_NOT_ACTIVE",
    );

    // 7. Delete tx1 -> restores wallet balance (+4.5M -> 16M) and reduces RAB actual to 4M
    await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${tx1.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: tx1.id }) },
    );
    expect(
      (await prisma.account.findUnique({ where: { id: bank.id } }))?.balance.toFixed(2),
    ).toBe("16000000.00");

    const rabAfterDelete = (
      await (
        await eventBudgetGet(
          authGet(`http://localhost/api/v1/event-budgets/${rab.id}`, owner.accessToken),
          { params: Promise.resolve({ id: rab.id }) },
        )
      ).json()
    ).data;
    expect(rabAfterDelete.totals.totalActual).toBe("4000000.00");

    // 8. DELETE Event Budget
    const delRabRes = await eventBudgetDelete(
      jsonRequest(
        `http://localhost/api/v1/event-budgets/${rab.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: rab.id }) },
    );
    expect(delRabRes.status).toBe(200);
  });

  it("completely isolates Event Budget (RAB) expenses from regular MonthlyBudget actuals and unbudgeted expenses", async () => {
    const owner = await registerOwner(
      "Isolation Home",
      "iso-rab@example.com",
    );

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Main Bank",
              type: "BANK",
              isShared: true,
              balance: "30000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const groceries = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Groceries" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const holiday = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Holiday" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Seed 2026-03 regular monthly budget
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-03",
        "PUT",
        {
          items: [
            { categoryId: groceries.id, plannedAmount: "2000000.00" },
            { categoryId: holiday.id, plannedAmount: "500000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );

    // Create Event Budget (RAB) for moving house
    const movingRab = (
      await (
        await eventBudgetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/event-budgets",
            "POST",
            {
              name: "Moving House RAB",
              items: [{ itemName: "Moving Truck", plannedAmount: "10000000.00" }],
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Log regular monthly Groceries expense: 400,000.00
    await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "400000.00",
          categoryId: groceries.id,
          accountSourceId: bank.id,
          date: "2026-03-10T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // Log massive 8,000,000.00 RAB expense ALSO tagged with Holiday category in 2026-03
    await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "8000000.00",
          categoryId: holiday.id,
          accountSourceId: bank.id,
          eventBudgetId: movingRab.id,
          eventBudgetItemId: movingRab.items[0].itemId,
          date: "2026-03-15T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // Regular MonthlyBudget for 2026-03 MUST show ONLY 400k regular expense, NOT the 8M RAB expense!
    const marBudget = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-03", owner.accessToken),
          { params: Promise.resolve({ periodYm: "2026-03" }) },
        )
      ).json()
    ).data;

    const groceriesLine = marBudget.items.find(
      (i: { categoryId: string }) => i.categoryId === groceries.id,
    );
    const holidayLine = marBudget.items.find(
      (i: { categoryId: string }) => i.categoryId === holiday.id,
    );
    expect(groceriesLine.actualAmount).toBe("400000.00");
    expect(holidayLine.actualAmount).toBe("0.00");
    expect(marBudget.totals.totalActual).toBe("400000.00");
    expect(marBudget.unbudgetedExpenses).toHaveLength(0);

    // Event Budget RAB accurately shows the 8,000,000.00 realization
    const rabDetail = (
      await (
        await eventBudgetGet(
          authGet(
            `http://localhost/api/v1/event-budgets/${movingRab.id}`,
            owner.accessToken,
          ),
          { params: Promise.resolve({ id: movingRab.id }) },
        )
      ).json()
    ).data;
    expect(rabDetail.totals.totalActual).toBe("8000000.00");
  });

  it("enforces strict multi-tenant household_id isolation and granular wealth RBAC on event budgets", async () => {
    const ownerA = await registerOwner("Household A", "a-rab@example.com");
    const ownerB = await registerOwner("Household B", "b-rab@example.com");

    const bankA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            { name: "Bank A", type: "BANK", balance: "10000000.00" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const rabB = (
      await (
        await eventBudgetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/event-budgets",
            "POST",
            {
              name: "Household B Wedding",
              items: [{ itemName: "Venue", plannedAmount: "50000000.00" }],
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Cross-tenant isolation
    expect(
      (
        await eventBudgetGet(
          authGet(
            `http://localhost/api/v1/event-budgets/${rabB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: rabB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await eventBudgetPatch(
          jsonRequest(
            `http://localhost/api/v1/event-budgets/${rabB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: rabB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await eventBudgetDelete(
          jsonRequest(
            `http://localhost/api/v1/event-budgets/${rabB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: rabB.id }) },
        )
      ).status,
    ).toBe(404);

    const crossTenantTx = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "500000.00",
          accountSourceId: bankA.id,
          eventBudgetId: rabB.id,
        },
        ownerA.accessToken,
      ),
    );
    expect(crossTenantTx.status).toBe(400);
    expect((await crossTenantTx.json()).error.code).toBe(
      "EVENT_BUDGET_NOT_FOUND",
    );

    // 2. RBAC: Member without "wealth" menu gets 403
    const childNoWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-rab@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    expect(
      (
        await eventBudgetsListGet(
          authGet(
            "http://localhost/api/v1/event-budgets",
            childNoWealth.accessToken,
          ),
        )
      ).status,
    ).toBe(403);
  });
});
