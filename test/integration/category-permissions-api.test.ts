import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  DELETE as budgetItemsDelete,
  POST as budgetItemsPost,
} from "@/app/api/v1/budgets/[periodYm]/items/route";
import {
  GET as budgetGet,
  PUT as budgetPut,
} from "@/app/api/v1/budgets/[periodYm]/route";
import { GET as categoryGet } from "@/app/api/v1/categories/[id]/route";
import {
  GET as categoriesListGet,
  POST as categoriesCreatePost,
} from "@/app/api/v1/categories/route";
import { PATCH as memberPermissionsPatch } from "@/app/api/v1/members/[id]/permissions/route";
import {
  GET as membersListGet,
  POST as membersCreatePost,
} from "@/app/api/v1/members/route";
import {
  GET as transactionGet,
  PATCH as transactionPatch,
} from "@/app/api/v1/transactions/[id]/route";
import {
  GET as transactionsListGet,
  POST as transactionsCreatePost,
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
      { ...input, password: "Password123!" },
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

describe("Granular Category-Level Access Control — Limited Member (Adik) (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("restricts Adik to 2 categories across categories, monthly budgets (no total leakage, read-only), and transactions while leaving Owner & unrestricted Spouse unaffected", async () => {
    const owner = await registerOwner(
      "Keluarga Pratama",
      "Kakak (Owner)",
      "owner@example.com",
    );

    const adik = await createAndLoginMember(owner.accessToken, {
      name: "Adik",
      email: "adik@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    const spouse = await createAndLoginMember(owner.accessToken, {
      name: "Spouse",
      email: "spouse@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [owner.memberId],
    });

    // Wallets: Shared wallet, Adik personal pocket, Owner private wallet
    const sharedBank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Shared Family Bank",
              type: "BANK",
              isShared: true,
              balance: "15000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const ownerPrivateWallet = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Owner Private Cash",
              type: "CASH",
              isShared: false,
              ownerMemberId: owner.memberId,
              balance: "2000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const adikPocket = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Uang Saku Adik",
              type: "POCKET",
              isShared: false,
              ownerMemberId: adik.id,
              balance: "1000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 2-level categories: Needs -> [Groceries, Utilities], Kids -> [Allowance Snacks, School Supplies]
    const needsMain = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Needs",
    });
    const groceries = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needsMain.id,
      name: "Groceries",
    });
    const utilities = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needsMain.id,
      name: "Utilities",
    });
    const kidsMain = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Kids Allowance",
    });
    const snacks = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: kidsMain.id,
      name: "Allowance Snacks",
    });
    const schoolSupplies = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: kidsMain.id,
      name: "School Supplies",
    });
    const unbudgetedFun = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needsMain.id,
      name: "Family Vacation",
    });

    // Owner configures Adik's category restrictions via PATCH /api/v1/members/[id]/permissions
    const permRes = await memberPermissionsPatch(
      jsonRequest(
        `http://localhost/api/v1/members/${adik.id}/permissions`,
        "PATCH",
        {
          allowedMenus: ["transactions", "budgets"],
          visibleMemberIds: [adik.id],
          isCategoryRestricted: true,
          allowedCategoryIds: [snacks.id, schoolSupplies.id],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: adik.id }) },
    );
    expect(permRes.status).toBe(200);
    const permBody = (await permRes.json()).data;
    expect(permBody.isCategoryRestricted).toBe(true);
    expect(permBody.allowedCategoryIds).toEqual([snacks.id, schoolSupplies.id]);

    // Verify GET /api/v1/auth/me and GET /api/v1/members return category restriction fields
    const adikMe = (
      await (
        await meGet(authGet("http://localhost/api/v1/auth/me", adik.accessToken))
      ).json()
    ).data;
    expect(adikMe.permissions.isCategoryRestricted).toBe(true);
    expect(adikMe.permissions.allowedCategoryIds).toEqual([
      snacks.id,
      schoolSupplies.id,
    ]);

    const ownerMembersList = (
      await (
        await membersListGet(
          authGet("http://localhost/api/v1/members", owner.accessToken),
        )
      ).json()
    ).data;
    const adikInList = ownerMembersList.find(
      (m: { id: string }) => m.id === adik.id,
    );
    expect(adikInList.permissions.isCategoryRestricted).toBe(true);
    expect(adikInList.permissions.allowedCategoryIds).toEqual([
      snacks.id,
      schoolSupplies.id,
    ]);

    // Set up full family monthly budget for 2026-04 (total 10,000,000.00):
    // Groceries 5M + Utilities 4M + Snacks 400k + School Supplies 600k = 10M
    const putBudgetRes = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04",
        "PUT",
        {
          items: [
            { categoryId: groceries.id, plannedAmount: "5000000.00" },
            { categoryId: utilities.id, plannedAmount: "4000000.00" },
            { categoryId: snacks.id, plannedAmount: "400000.00" },
            { categoryId: schoolSupplies.id, plannedAmount: "600000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(putBudgetRes.status).toBe(200);

    // Owner logs expenses across family categories + also logs a Snacks expense on Owner's side
    const ownerGroceriesTx = (
      await (
        await transactionsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/transactions",
            "POST",
            {
              date: "2026-04-02T10:00:00.000Z",
              type: "EXPENSE",
              amount: "3200000.00",
              accountSourceId: sharedBank.id,
              categoryId: groceries.id,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data.transaction;

    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-03T10:00:00.000Z",
          type: "EXPENSE",
          amount: "800000.00",
          accountSourceId: sharedBank.id,
          categoryId: unbudgetedFun.id,
        },
        owner.accessToken,
      ),
    );

    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-04T10:00:00.000Z",
          type: "EXPENSE",
          amount: "50000.00",
          accountSourceId: sharedBank.id,
          categoryId: snacks.id,
        },
        owner.accessToken,
      ),
    );

    // 1. GET /api/v1/categories for Adik returns ONLY the 2 allowed categories + parent main category marked isHierarchyContextOnly=true
    const adikCategoriesRes = await categoriesListGet(
      authGet("http://localhost/api/v1/categories", adik.accessToken),
    );
    expect(adikCategoriesRes.status).toBe(200);
    const adikCategories: Array<{
      id: string;
      isHierarchyContextOnly: boolean;
    }> = (await adikCategoriesRes.json()).data;

    expect(adikCategories.map((c) => c.id)).toEqual(
      expect.arrayContaining([kidsMain.id, snacks.id, schoolSupplies.id]),
    );
    expect(adikCategories).toHaveLength(3);
    expect(
      adikCategories.find((c) => c.id === kidsMain.id)?.isHierarchyContextOnly,
    ).toBe(true);
    expect(
      adikCategories.find((c) => c.id === snacks.id)?.isHierarchyContextOnly,
    ).toBe(false);
    expect(
      adikCategories.find((c) => c.id === schoolSupplies.id)
        ?.isHierarchyContextOnly,
    ).toBe(false);

    // Direct GET on disallowed category returns 403
    expect(
      (
        await categoryGet(
          authGet(
            `http://localhost/api/v1/categories/${groceries.id}`,
            adik.accessToken,
          ),
          { params: Promise.resolve({ id: groceries.id }) },
        )
      ).status,
    ).toBe(403);

    // 2. Adik logs an expense in an allowed category (Allowance Snacks) using Adik's pocket -> 201
    const adikSnackTxRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-05T14:00:00.000Z",
          type: "EXPENSE",
          amount: "150000.00",
          accountSourceId: adikPocket.id,
          categoryId: snacks.id,
          note: "Jajan sekolah",
        },
        adik.accessToken,
      ),
    );
    expect(adikSnackTxRes.status).toBe(201);
    const adikSnackTx = (await adikSnackTxRes.json()).data.transaction;

    // Adik CANNOT log an expense in an unallowed category (Groceries) -> 403
    const adikDisallowedCatTx = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-05T15:00:00.000Z",
          type: "EXPENSE",
          amount: "50000.00",
          accountSourceId: adikPocket.id,
          categoryId: groceries.id,
        },
        adik.accessToken,
      ),
    );
    expect(adikDisallowedCatTx.status).toBe(403);
    expect((await adikDisallowedCatTx.json()).error.code).toBe(
      "CATEGORY_ACCESS_DENIED",
    );

    // Adik CANNOT use quickAddCategory -> 403
    const adikQuickAddAttempt = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-05T15:00:00.000Z",
          type: "EXPENSE",
          amount: "50000.00",
          accountSourceId: adikPocket.id,
          quickAddCategory: { name: "Secret Games", parentId: kidsMain.id },
        },
        adik.accessToken,
      ),
    );
    expect(adikQuickAddAttempt.status).toBe(403);

    // Adik CANNOT spend from Owner's private wallet even with an allowed category -> 403
    const adikPrivateWalletAttempt = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-04-05T15:30:00.000Z",
          type: "EXPENSE",
          amount: "50000.00",
          accountSourceId: ownerPrivateWallet.id,
          categoryId: snacks.id,
        },
        adik.accessToken,
      ),
    );
    expect(adikPrivateWalletAttempt.status).toBe(403);
    expect((await adikPrivateWalletAttempt.json()).error.code).toBe(
      "ACCOUNT_VISIBILITY_DENIED",
    );

    // Adik CANNOT PATCH own transaction to switch into a disallowed category -> 403
    const adikBadPatch = await transactionPatch(
      jsonRequest(
        `http://localhost/api/v1/transactions/${adikSnackTx.id}`,
        "PATCH",
        { categoryId: groceries.id },
        adik.accessToken,
      ),
      { params: Promise.resolve({ id: adikSnackTx.id }) },
    );
    expect(adikBadPatch.status).toBe(403);
    expect((await adikBadPatch.json()).error.code).toBe(
      "CATEGORY_ACCESS_DENIED",
    );

    // Adik GET /api/v1/transactions returns ONLY Adik's allowed-category transaction
    const adikTxList = await (
      await transactionsListGet(
        authGet("http://localhost/api/v1/transactions", adik.accessToken),
      )
    ).json();
    expect(adikTxList.meta.total).toBe(1);
    expect(adikTxList.data.map((t: { id: string }) => t.id)).toEqual([
      adikSnackTx.id,
    ]);

    // Adik GET /api/v1/transactions?categoryId=groceries or direct GET on owner tx -> 403
    expect(
      (
        await transactionsListGet(
          authGet(
            `http://localhost/api/v1/transactions?categoryId=${groceries.id}`,
            adik.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await transactionGet(
          authGet(
            `http://localhost/api/v1/transactions/${ownerGroceriesTx.id}`,
            adik.accessToken,
          ),
          { params: Promise.resolve({ id: ownerGroceriesTx.id }) },
        )
      ).status,
    ).toBe(403);

    // 3. GET /api/v1/budgets/2026-04 for Adik returns ONLY the 2 categories & recalculates all totals/shares with ZERO family leakage!
    const adikBudgetRes = await budgetGet(
      authGet("http://localhost/api/v1/budgets/2026-04", adik.accessToken),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(adikBudgetRes.status).toBe(200);
    const adikBudget = (await adikBudgetRes.json()).data;

    expect(adikBudget.items).toHaveLength(2);
    expect(
      adikBudget.items.map((i: { categoryId: string }) => i.categoryId),
    ).toEqual(expect.arrayContaining([snacks.id, schoolSupplies.id]));
    // Unbudgeted family vacation (800k by Owner) is NOT leaked!
    expect(adikBudget.unbudgetedExpenses).toEqual([]);
    // Totals reflect ONLY Snacks (400k) + School Supplies (600k) = 1,000,000.00 (NOT 10,000,000.00!)
    // Actual reflects ONLY Adik's 150,000.00 (Owner's 50k on Snacks excluded by visibleMemberIds!)
    expect(adikBudget.totals.totalPlanned).toBe("1000000.00");
    expect(adikBudget.totals.totalBudgetedActual).toBe("150000.00");
    expect(adikBudget.totals.totalUnbudgetedActual).toBe("0.00");
    expect(adikBudget.totals.totalActual).toBe("150000.00");
    expect(adikBudget.totals.remainingBalance).toBe("850000.00");

    // Proportions sum to 100% of Adik's 1M filtered budget (40% + 60%), never revealing 10M household total!
    const snacksLine = adikBudget.items.find(
      (i: { categoryId: string }) => i.categoryId === snacks.id,
    );
    const schoolLine = adikBudget.items.find(
      (i: { categoryId: string }) => i.categoryId === schoolSupplies.id,
    );
    expect(snacksLine.plannedSharePercent).toBe(40);
    expect(schoolLine.plannedSharePercent).toBe(60);

    // 4. Adik gets 403 Forbidden on ALL budget write endpoints and disallowed menus
    const adikPutBudget = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04",
        "PUT",
        { items: [{ categoryId: snacks.id, plannedAmount: "9999999.00" }] },
        adik.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(adikPutBudget.status).toBe(403);
    expect((await adikPutBudget.json()).error.code).toBe("BUDGET_READ_ONLY");

    const adikPostBudgetItem = await budgetItemsPost(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04/items",
        "POST",
        { categoryId: snacks.id, plannedAmount: "900000.00" },
        adik.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(adikPostBudgetItem.status).toBe(403);
    expect((await adikPostBudgetItem.json()).error.code).toBe(
      "BUDGET_READ_ONLY",
    );

    const adikDeleteBudgetItem = await budgetItemsDelete(
      jsonRequest(
        `http://localhost/api/v1/budgets/2026-04/items?categoryId=${snacks.id}`,
        "DELETE",
        undefined,
        adik.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(adikDeleteBudgetItem.status).toBe(403);

    const adikDisallowedMenu = await membersListGet(
      authGet("http://localhost/api/v1/members", adik.accessToken),
    );
    expect(adikDisallowedMenu.status).toBe(403);
    expect((await adikDisallowedMenu.json()).error.code).toBe(
      "MENU_ACCESS_DENIED",
    );

    // 5. Owner and unrestricted Spouse remain completely unaffected!
    const ownerBudget = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-04", owner.accessToken),
          { params: Promise.resolve({ periodYm: "2026-04" }) },
        )
      ).json()
    ).data;
    expect(ownerBudget.items).toHaveLength(4);
    expect(ownerBudget.totals.totalPlanned).toBe("10000000.00");
    expect(ownerBudget.totals.totalActual).toBe("4200000.00"); // 3.2M + 800k + 50k + 150k
    expect(ownerBudget.unbudgetedExpenses).toHaveLength(1);

    const spouseBudget = (
      await (
        await budgetGet(
          authGet("http://localhost/api/v1/budgets/2026-04", spouse.accessToken),
          { params: Promise.resolve({ periodYm: "2026-04" }) },
        )
      ).json()
    ).data;
    expect(spouseBudget.items).toHaveLength(4);
    expect(spouseBudget.totals.totalPlanned).toBe("10000000.00");
  });

  it("rejects cross-tenant category IDs in PATCH /api/v1/members/[id]/permissions", async () => {
    const ownerA = await registerOwner(
      "Household A",
      "Owner A",
      "owner-a@example.com",
    );
    const ownerB = await registerOwner(
      "Household B",
      "Owner B",
      "owner-b@example.com",
    );

    const memberA = await createAndLoginMember(ownerA.accessToken, {
      name: "Adik A",
      email: "adik-a@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    const categoryB = await createCategory(ownerB.accessToken, {
      type: "EXPENSE",
      name: "Secret B Category",
    });

    const crossTenantPerm = await memberPermissionsPatch(
      jsonRequest(
        `http://localhost/api/v1/members/${memberA.id}/permissions`,
        "PATCH",
        {
          allowedMenus: ["transactions", "budgets"],
          visibleMemberIds: [memberA.id],
          isCategoryRestricted: true,
          allowedCategoryIds: [categoryB.id],
        },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ id: memberA.id }) },
    );

    expect(crossTenantPerm.status).toBe(400);
    expect((await crossTenantPerm.json()).error.code).toBe(
      "INVALID_ALLOWED_CATEGORIES",
    );
  });
});
