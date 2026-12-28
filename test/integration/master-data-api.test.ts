import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  DELETE as accountDelete,
  GET as accountGet,
  PATCH as accountPatch,
} from "@/app/api/v1/accounts/[id]/route";
import {
  GET as accountsListGet,
  POST as accountsCreatePost,
} from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as categoryArchivePost } from "@/app/api/v1/categories/[id]/archive/route";
import {
  GET as categoryGet,
  PATCH as categoryPatch,
} from "@/app/api/v1/categories/[id]/route";
import {
  GET as categoriesListGet,
  POST as categoriesCreatePost,
} from "@/app/api/v1/categories/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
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

describe("Master Data — Accounts & Categories API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("supports full Accounts CRUD (BANK, EWALLET, CASH, POCKET, CREDIT_CARD) and Soft Archive", async () => {
    const owner = await registerOwner("Pratama Home", "owner@example.com");

    // 1. Emergency fund BANK account with exact decimal balance
    const bankRes = await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "BCA Emergency",
          type: "BANK",
          isShared: true,
          isEmergencyFund: true,
          balance: "25000000.75",
        },
        owner.accessToken,
      ),
    );
    expect(bankRes.status).toBe(201);
    const bank = (await bankRes.json()).data;
    expect(bank.balance).toBe("25000000.75");
    expect(bank.isEmergencyFund).toBe(true);
    expect(bank.creditLimit).toBeNull();

    // 2. CREDIT_CARD account auto-initializes availableLimit = creditLimit
    const ccRes = await accountsCreatePost(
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
    );
    expect(ccRes.status).toBe(201);
    const cc = (await ccRes.json()).data;
    expect(cc.creditLimit).toBe("20000000.00");
    expect(cc.availableLimit).toBe("20000000.00");

    // Rejects CREDIT_CARD with availableLimit > creditLimit
    const invalidCcPatch = await accountPatch(
      jsonRequest(
        `http://localhost/api/v1/accounts/${cc.id}`,
        "PATCH",
        { availableLimit: "25000000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: cc.id }) },
    );
    expect(invalidCcPatch.status).toBe(400);

    // Valid PATCH on BANK account
    const patchBankRes = await accountPatch(
      jsonRequest(
        `http://localhost/api/v1/accounts/${bank.id}`,
        "PATCH",
        { name: "BCA Dana Darurat" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: bank.id }) },
    );
    expect(patchBankRes.status).toBe(200);
    expect((await patchBankRes.json()).data.name).toBe("BCA Dana Darurat");

    // Soft Archive via DELETE — never hard deletes, preserves row & archivedAt
    const archiveRes = await accountDelete(
      jsonRequest(
        `http://localhost/api/v1/accounts/${cc.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: cc.id }) },
    );
    expect(archiveRes.status).toBe(200);
    const archivedCc = (await archiveRes.json()).data;
    expect(archivedCc.isActive).toBe(false);
    expect(archivedCc.archivedAt).not.toBeNull();

    // Still exists in database
    const dbCc = await prisma.account.findUnique({ where: { id: cc.id } });
    expect(dbCc).not.toBeNull();
    expect(dbCc?.isActive).toBe(false);

    // Hidden from default active dropdown list, visible with includeArchived=true
    const activeList = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", owner.accessToken),
        )
      ).json()
    ).data;
    expect(activeList.map((a: { id: string }) => a.id)).toEqual([bank.id]);

    const allList = (
      await (
        await accountsListGet(
          authGet(
            "http://localhost/api/v1/accounts?includeArchived=true",
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(allList).toHaveLength(2);
  });

  it("enforces Shared vs Personal account visibility according to is_shared and visible_member_ids", async () => {
    const owner = await registerOwner("Visibility Home", "owner@example.com");

    const spouse = await createAndLoginMember(owner.accessToken, {
      name: "Spouse",
      email: "spouse@example.com",
      allowedMenus: ["dashboard", "transactions", "budgets"],
      visibleMemberIds: [owner.memberId],
    });
    const child = await createAndLoginMember(owner.accessToken, {
      name: "Child",
      email: "child@example.com",
      allowedMenus: ["transactions"],
      visibleMemberIds: [],
    });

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
              balance: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const ownerPersonal = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Owner Personal Cash",
              type: "CASH",
              isShared: false,
              ownerMemberId: owner.memberId,
              balance: "500000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Child creates their own personal pocket
    const childPocketRes = await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Child Allowance Pocket",
          type: "POCKET",
          isShared: false,
          balance: "250000.00",
        },
        child.accessToken,
      ),
    );
    expect(childPocketRes.status).toBe(201);
    const childPocket = (await childPocketRes.json()).data;

    // Child CANNOT create a shared account
    const childSharedAttempt = await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Illegal Shared",
          type: "EWALLET",
          isShared: true,
        },
        child.accessToken,
      ),
    );
    expect(childSharedAttempt.status).toBe(403);

    // Child sees ONLY Shared Family Bank + Child Allowance Pocket (Owner Personal HIDDEN)
    const childAccounts = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", child.accessToken),
        )
      ).json()
    ).data;
    const childAccountIds = childAccounts.map((a: { id: string }) => a.id);
    expect(childAccountIds).toEqual(
      expect.arrayContaining([sharedBank.id, childPocket.id]),
    );
    expect(childAccountIds).not.toContain(ownerPersonal.id);

    // Child direct GET on Owner's personal account is forbidden
    const childReadOwnerPersonal = await accountGet(
      authGet(
        `http://localhost/api/v1/accounts/${ownerPersonal.id}`,
        child.accessToken,
      ),
      { params: Promise.resolve({ id: ownerPersonal.id }) },
    );
    expect(childReadOwnerPersonal.status).toBe(403);
    expect((await childReadOwnerPersonal.json()).error.code).toBe(
      "ACCOUNT_VISIBILITY_DENIED",
    );

    // Spouse (visibleMemberIds includes owner + spouse, excludes child) sees Shared + Owner Personal, NOT Child Pocket
    const spouseAccounts = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", spouse.accessToken),
        )
      ).json()
    ).data;
    const spouseAccountIds = spouseAccounts.map((a: { id: string }) => a.id);
    expect(spouseAccountIds).toEqual(
      expect.arrayContaining([sharedBank.id, ownerPersonal.id]),
    );
    expect(spouseAccountIds).not.toContain(childPocket.id);

    // Owner sees ALL 3 accounts
    const ownerAccounts = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", owner.accessToken),
        )
      ).json()
    ).data;
    expect(ownerAccounts).toHaveLength(3);
  });

  it("supports Income (ACTIVE/PASSIVE) & 2-level Expense Categories and preserves history on Soft Archive", async () => {
    const owner = await registerOwner("Category Home", "cat-owner@example.com");

    // 1. Create ACTIVE & PASSIVE Income categories
    const salaryRes = await categoriesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/categories",
        "POST",
        {
          type: "INCOME",
          incomeClass: "ACTIVE",
          name: "Monthly Salary",
        },
        owner.accessToken,
      ),
    );
    expect(salaryRes.status).toBe(201);

    const dividendRes = await categoriesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/categories",
        "POST",
        {
          type: "INCOME",
          incomeClass: "PASSIVE",
          name: "Stock Dividends",
        },
        owner.accessToken,
      ),
    );
    expect(dividendRes.status).toBe(201);

    // Rejects INCOME without incomeClass
    const badIncomeRes = await categoriesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/categories",
        "POST",
        {
          type: "INCOME",
          name: "Missing Class",
        },
        owner.accessToken,
      ),
    );
    expect(badIncomeRes.status).toBe(400);

    // 2. Create 2-level Expense categories (Main + Sub-Categories)
    const mainExpense = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            {
              type: "EXPENSE",
              name: "Needs",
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
            {
              type: "EXPENSE",
              parentId: mainExpense.id,
              name: "Groceries",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const vehicleTax = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            {
              type: "EXPENSE",
              parentId: mainExpense.id,
              name: "Vehicle Tax",
              isSinkingFund: true,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(vehicleTax.isSinkingFund).toBe(true);

    // Rejects 3rd-level nesting
    const thirdLevelRes = await categoriesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/categories",
        "POST",
        {
          type: "EXPENSE",
          parentId: groceries.id,
          name: "Organic Vegetables",
        },
        owner.accessToken,
      ),
    );
    expect(thirdLevelRes.status).toBe(400);
    expect((await thirdLevelRes.json()).error.code).toBe(
      "MAX_CATEGORY_DEPTH_EXCEEDED",
    );

    // Seed historical transaction & monthly budget item referencing Groceries
    const account = await prisma.account.create({
      data: {
        householdId: owner.householdId,
        name: "Cash",
        type: "CASH",
        balance: "1000000.00",
      },
    });
    const historicalTx = await prisma.transaction.create({
      data: {
        householdId: owner.householdId,
        memberId: owner.memberId,
        date: new Date("2026-01-15T10:00:00.000Z"),
        periodYm: "2026-01",
        type: "EXPENSE",
        amount: "150000.00",
        categoryId: groceries.id,
        accountSourceId: account.id,
        createdBy: owner.memberId,
      },
    });
    const historicalBudget = await prisma.monthlyBudget.create({
      data: {
        householdId: owner.householdId,
        periodYm: "2026-01",
        items: {
          create: {
            householdId: owner.householdId,
            categoryId: groceries.id,
            plannedAmount: "2000000.00",
          },
        },
      },
      include: { items: true },
    });

    // 3. Soft Archive Groceries via /api/v1/categories/[id]/archive
    const archiveGroceriesRes = await categoryArchivePost(
      jsonRequest(
        `http://localhost/api/v1/categories/${groceries.id}/archive`,
        "POST",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: groceries.id }) },
    );
    expect(archiveGroceriesRes.status).toBe(200);
    const archivedBody = (await archiveGroceriesRes.json()).data;
    expect(archivedBody.category.isActive).toBe(false);
    expect(archivedBody.category.archivedAt).not.toBeNull();

    // Hidden from active categories dropdown
    const activeCats = (
      await (
        await categoriesListGet(
          authGet("http://localhost/api/v1/categories", owner.accessToken),
        )
      ).json()
    ).data;
    expect(activeCats.map((c: { id: string }) => c.id)).not.toContain(
      groceries.id,
    );

    // Visible when includeArchived=true
    const allCats = (
      await (
        await categoriesListGet(
          authGet(
            "http://localhost/api/v1/categories?includeArchived=true",
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(allCats.map((c: { id: string }) => c.id)).toContain(groceries.id);

    // Historical transaction and budget item remain 100% intact with categoryId preserved
    const txAfterArchive = await prisma.transaction.findUnique({
      where: { id: historicalTx.id },
      include: { category: true },
    });
    expect(txAfterArchive?.categoryId).toBe(groceries.id);
    expect(txAfterArchive?.category?.name).toBe("Groceries");

    const budgetItemAfterArchive = await prisma.monthlyBudgetItem.findUnique({
      where: { id: historicalBudget.items[0]!.id },
      include: { category: true },
    });
    expect(budgetItemAfterArchive?.categoryId).toBe(groceries.id);
    expect(budgetItemAfterArchive?.category.isActive).toBe(false);

    // 4. Archiving Main Category cascades soft archive to remaining active sub-categories
    const archiveMainRes = await categoryArchivePost(
      jsonRequest(
        `http://localhost/api/v1/categories/${mainExpense.id}/archive`,
        "POST",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: mainExpense.id }) },
    );
    expect(archiveMainRes.status).toBe(200);
    const mainArchiveData = (await archiveMainRes.json()).data;
    expect(mainArchiveData.category.isActive).toBe(false);
    expect(mainArchiveData.archivedChildrenCount).toBe(1); // Vehicle Tax was archived too

    const vehicleTaxAfter = await prisma.category.findUnique({
      where: { id: vehicleTax.id },
    });
    expect(vehicleTaxAfter?.isActive).toBe(false);
    expect(vehicleTaxAfter?.archivedAt).not.toBeNull();
  });

  it("enforces strict cross-tenant isolation on accounts and categories", async () => {
    const ownerA = await registerOwner("Household A", "a@example.com");
    const ownerB = await registerOwner("Household B", "b@example.com");

    const accountB = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            { name: "Bank B", type: "BANK", balance: "500000.00" },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    const categoryB = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { type: "EXPENSE", name: "Bills B" },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // Owner A cannot read, edit, or archive Household B's account
    expect(
      (
        await accountGet(
          authGet(
            `http://localhost/api/v1/accounts/${accountB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: accountB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await accountPatch(
          jsonRequest(
            `http://localhost/api/v1/accounts/${accountB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: accountB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await accountDelete(
          jsonRequest(
            `http://localhost/api/v1/accounts/${accountB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: accountB.id }) },
        )
      ).status,
    ).toBe(404);

    // Owner A cannot assign Household B's member as ownerMemberId
    const crossOwnerAccount = await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Cross Owner Wallet",
          type: "CASH",
          isShared: false,
          ownerMemberId: ownerB.memberId,
        },
        ownerA.accessToken,
      ),
    );
    expect(crossOwnerAccount.status).toBe(400);
    expect((await crossOwnerAccount.json()).error.code).toBe(
      "INVALID_ACCOUNT_OWNER",
    );

    // Owner A cannot read, edit, archive, or nest under Household B's category
    expect(
      (
        await categoryGet(
          authGet(
            `http://localhost/api/v1/categories/${categoryB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: categoryB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await categoryPatch(
          jsonRequest(
            `http://localhost/api/v1/categories/${categoryB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: categoryB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await categoryArchivePost(
          jsonRequest(
            `http://localhost/api/v1/categories/${categoryB.id}/archive`,
            "POST",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: categoryB.id }) },
        )
      ).status,
    ).toBe(404);

    const crossParentCat = await categoriesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/categories",
        "POST",
        {
          type: "EXPENSE",
          parentId: categoryB.id,
          name: "Injected Sub",
        },
        ownerA.accessToken,
      ),
    );
    expect(crossParentCat.status).toBe(400);
    expect((await crossParentCat.json()).error.code).toBe(
      "PARENT_CATEGORY_NOT_FOUND",
    );
  });
});
