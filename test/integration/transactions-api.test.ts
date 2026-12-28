import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import {
  DELETE as transactionDelete,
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

async function createAccount(
  token: string,
  body: Record<string, unknown>,
): Promise<{ id: string; balance: string }> {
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

async function getAccountBalance(accountId: string): Promise<string> {
  const row = await prisma.account.findUniqueOrThrow({
    where: { id: accountId },
  });
  return row.balance.toFixed(2);
}

describe("Unified Transaction Engine API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("orchestrates INCOME, EXPENSE (+ quick-add category & flags), internal/external SAVING, TRANSFER (+ adminFee), and ADJUSTMENT atomically", async () => {
    const owner = await registerOwner("Ledger Home", "ledger@example.com");

    const bank = await createAccount(owner.accessToken, {
      name: "BCA Main",
      type: "BANK",
      balance: "1000000.00",
    });
    const ewallet = await createAccount(owner.accessToken, {
      name: "GoPay",
      type: "EWALLET",
      balance: "0.00",
    });
    const pocket = await createAccount(owner.accessToken, {
      name: "Emergency Pocket",
      type: "POCKET",
      isEmergencyFund: true,
      balance: "0.00",
    });

    const salaryCat = await createCategory(owner.accessToken, {
      type: "INCOME",
      incomeClass: "ACTIVE",
      name: "Salary",
    });
    const needsMain = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      name: "Needs",
    });
    const bankFeeCat = await createCategory(owner.accessToken, {
      type: "EXPENSE",
      parentId: needsMain.id,
      name: "Bank Admin Fees",
    });

    // 1. INCOME: +10,000,000 -> bank = 11,000,000.00
    const incomeRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-01T09:00:00.000Z",
          type: "INCOME",
          amount: "10000000.00",
          accountDestId: bank.id,
          categoryId: salaryCat.id,
          note: "December salary",
        },
        owner.accessToken,
      ),
    );
    expect(incomeRes.status).toBe(201);
    const incomeData = (await incomeRes.json()).data;
    expect(incomeData.transaction.periodYm).toBe("2026-12");
    expect(incomeData.transaction.createdBy).toBe(owner.memberId);
    expect(await getAccountBalance(bank.id)).toBe("11000000.00");

    // 2. EXPENSE with inline quickAddCategory + isReimbursable & isSplit: -150,500.25 -> bank = 10,849,499.75
    const expenseRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-02T12:00:00.000Z",
          type: "EXPENSE",
          amount: "150500.25",
          accountSourceId: bank.id,
          quickAddCategory: {
            name: "Team Lunch",
            parentId: needsMain.id,
          },
          isReimbursable: true,
          isSplit: true,
          note: "Client lunch",
        },
        owner.accessToken,
      ),
    );
    expect(expenseRes.status).toBe(201);
    const expenseData = (await expenseRes.json()).data;
    expect(expenseData.createdCategoryId).not.toBeNull();
    expect(expenseData.transaction.categoryId).toBe(
      expenseData.createdCategoryId,
    );
    expect(expenseData.transaction.isReimbursable).toBe(true);
    expect(expenseData.transaction.isSplit).toBe(true);
    expect(await getAccountBalance(bank.id)).toBe("10849499.75");

    // 3. SAVING (internal source): bank -> pocket 2,000,000.00 -> bank = 8,849,499.75, pocket = 2,000,000.00
    const internalSaveRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-03T10:00:00.000Z",
          type: "SAVING",
          amount: "2000000.00",
          accountSourceId: bank.id,
          accountDestId: pocket.id,
          note: "Monthly emergency fund allocation",
        },
        owner.accessToken,
      ),
    );
    expect(internalSaveRes.status).toBe(201);
    const internalSaveData = (await internalSaveRes.json()).data;
    expect(internalSaveData.companionTransactions).toHaveLength(0);
    expect(await getAccountBalance(bank.id)).toBe("8849499.75");
    expect(await getAccountBalance(pocket.id)).toBe("2000000.00");

    // 4. SAVING (external source): auto-records companion INCOME + increases pocket ONCE by 1,500,000.00 -> pocket = 3,500,000.00
    const externalSaveRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-04T10:00:00.000Z",
          type: "SAVING",
          amount: "1500000.00",
          accountSourceId: null,
          accountDestId: pocket.id,
          incomeCategoryId: salaryCat.id,
          note: "Year-end bonus direct to emergency fund",
        },
        owner.accessToken,
      ),
    );
    expect(externalSaveRes.status).toBe(201);
    const externalSaveData = (await externalSaveRes.json()).data;
    expect(externalSaveData.companionTransactions).toHaveLength(1);
    expect(externalSaveData.companionTransactions[0].type).toBe("INCOME");
    expect(externalSaveData.companionTransactions[0].amount).toBe("1500000.00");
    expect(externalSaveData.companionTransactions[0].accountDestId).toBeNull();
    expect(await getAccountBalance(pocket.id)).toBe("3500000.00");

    // 5. TRANSFER + adminFee: 500,000 bank -> ewallet + 6,500 fee EXPENSE from bank
    // bank = 8,849,499.75 - 506,500.00 = 8,342,999.75; ewallet = 500,000.00
    const transferRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-05T11:00:00.000Z",
          type: "TRANSFER",
          amount: "500000.00",
          accountSourceId: bank.id,
          accountDestId: ewallet.id,
          adminFee: "6500.00",
          adminFeeCategoryId: bankFeeCat.id,
          note: "Top up GoPay",
        },
        owner.accessToken,
      ),
    );
    expect(transferRes.status).toBe(201);
    const transferData = (await transferRes.json()).data;
    expect(transferData.transaction.type).toBe("TRANSFER");
    expect(transferData.companionTransactions).toHaveLength(1);
    expect(transferData.companionTransactions[0].type).toBe("EXPENSE");
    expect(transferData.companionTransactions[0].amount).toBe("6500.00");
    expect(transferData.companionTransactions[0].categoryId).toBe(
      bankFeeCat.id,
    );
    expect(await getAccountBalance(bank.id)).toBe("8342999.75");
    expect(await getAccountBalance(ewallet.id)).toBe("500000.00");

    // 6. ADJUSTMENT with actualBalance: reconcile ewallet 500,000.00 -> 475,250.50 (delta = -24,749.50)
    const adjRes = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-12-06T18:00:00.000Z",
          type: "ADJUSTMENT",
          actualBalance: "475250.50",
          accountDestId: ewallet.id,
          note: "Reconcile GoPay real balance",
        },
        owner.accessToken,
      ),
    );
    expect(adjRes.status).toBe(201);
    const adjData = (await adjRes.json()).data;
    expect(adjData.transaction.type).toBe("ADJUSTMENT");
    expect(adjData.transaction.amount).toBe("-24749.50");
    expect(await getAccountBalance(ewallet.id)).toBe("475250.50");
  });

  it("rolls back the entire prisma.$transaction atomically when a cross-step fails", async () => {
    const owner = await registerOwner("ACID Home", "acid@example.com");
    const bank = await createAccount(owner.accessToken, {
      name: "BCA",
      type: "BANK",
      balance: "1000000.00",
    });
    const ewallet = await createAccount(owner.accessToken, {
      name: "OVO",
      type: "EWALLET",
      balance: "100000.00",
    });

    // TRANSFER creates the primary row first, then validates adminFeeCategoryId (fails with 404).
    // The entire DB transaction MUST roll back so zero rows are created and balances stay untouched!
    const failedTransfer = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "TRANSFER",
          amount: "200000.00",
          accountSourceId: bank.id,
          accountDestId: ewallet.id,
          adminFee: "2500.00",
          adminFeeCategoryId: "non_existent_category_id",
        },
        owner.accessToken,
      ),
    );
    expect(failedTransfer.status).toBe(404);

    // Zero transactions persisted and balances completely unchanged
    const txCount = await prisma.transaction.count({
      where: { householdId: owner.householdId },
    });
    expect(txCount).toBe(0);
    expect(await getAccountBalance(bank.id)).toBe("1000000.00");
    expect(await getAccountBalance(ewallet.id)).toBe("100000.00");
  });

  it("supports Edit and Delete with full atomic rollback, balance recalculation, and audit fields", async () => {
    const owner = await registerOwner("Rollback Home", "rollback@example.com");

    const accA = await createAccount(owner.accessToken, {
      name: "Bank A",
      type: "BANK",
      balance: "1000000.00",
    });
    const accB = await createAccount(owner.accessToken, {
      name: "Bank B",
      type: "BANK",
      balance: "500000.00",
    });

    const createExp = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          date: "2026-11-15T10:00:00.000Z",
          type: "EXPENSE",
          amount: "200000.00",
          accountSourceId: accA.id,
          note: "Initial grocery run",
        },
        owner.accessToken,
      ),
    );
    const expTx = (await createExp.json()).data.transaction;
    expect(await getAccountBalance(accA.id)).toBe("800000.00");
    expect(await getAccountBalance(accB.id)).toBe("500000.00");

    // Edit: switch from accA (200k) to accB (350k) and change date to 2026-12
    const patchRes = await transactionPatch(
      jsonRequest(
        `http://localhost/api/v1/transactions/${expTx.id}`,
        "PATCH",
        {
          date: "2026-12-01T10:00:00.000Z",
          amount: "350000.00",
          accountSourceId: accB.id,
          note: "Corrected grocery run",
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: expTx.id }) },
    );
    expect(patchRes.status).toBe(200);
    const updatedTx = (await patchRes.json()).data;
    expect(updatedTx.periodYm).toBe("2026-12");
    expect(updatedTx.createdBy).toBe(owner.memberId);
    expect(updatedTx.updatedBy).toBe(owner.memberId);
    expect(await getAccountBalance(accA.id)).toBe("1000000.00"); // Fully rolled back
    expect(await getAccountBalance(accB.id)).toBe("150000.00"); // 500k - 350k

    // Delete: atomically restores accB back to 500,000.00
    const deleteRes = await transactionDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${expTx.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: expTx.id }) },
    );
    expect(deleteRes.status).toBe(200);
    const deleteData = (await deleteRes.json()).data;
    expect(deleteData.deleted).toBe(true);
    expect(deleteData.reversedDeltas).toEqual([
      { accountId: accB.id, delta: "350000.00" },
    ]);
    expect(await getAccountBalance(accB.id)).toBe("500000.00");

    // Deleted transaction no longer exists
    const getAfterDelete = await transactionGet(
      authGet(
        `http://localhost/api/v1/transactions/${expTx.id}`,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: expTx.id }) },
    );
    expect(getAfterDelete.status).toBe(404);
  });

  it("enforces visible_member_ids on read, personal account protection, and cross-tenant isolation", async () => {
    const ownerA = await registerOwner("Family A", "owner-a@example.com");
    const ownerB = await registerOwner("Family B", "owner-b@example.com");

    const spouseA = await createAndLoginMember(ownerA.accessToken, {
      name: "Spouse A",
      email: "spouse-a@example.com",
      allowedMenus: ["transactions"],
      visibleMemberIds: [ownerA.memberId],
    });
    const childA = await createAndLoginMember(ownerA.accessToken, {
      name: "Child A",
      email: "child-a@example.com",
      allowedMenus: ["transactions"],
      visibleMemberIds: [],
    });

    const sharedWalletA = await createAccount(ownerA.accessToken, {
      name: "Shared A",
      type: "BANK",
      isShared: true,
      balance: "5000000.00",
    });
    const ownerPersonalA = await createAccount(ownerA.accessToken, {
      name: "Owner Personal A",
      type: "CASH",
      isShared: false,
      ownerMemberId: ownerA.memberId,
      balance: "1000000.00",
    });

    // Owner, Spouse, and Child each log an expense
    const ownerTx = (
      await (
        await transactionsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/transactions",
            "POST",
            {
              type: "EXPENSE",
              amount: "100000.00",
              accountSourceId: ownerPersonalA.id,
              note: "Owner expense",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data.transaction;

    const spouseTx = (
      await (
        await transactionsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/transactions",
            "POST",
            {
              type: "EXPENSE",
              amount: "50000.00",
              accountSourceId: sharedWalletA.id,
              note: "Spouse expense",
            },
            spouseA.accessToken,
          ),
        )
      ).json()
    ).data.transaction;

    const childTx = (
      await (
        await transactionsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/transactions",
            "POST",
            {
              type: "EXPENSE",
              amount: "25000.00",
              accountSourceId: sharedWalletA.id,
              note: "Child allowance spend",
            },
            childA.accessToken,
          ),
        )
      ).json()
    ).data.transaction;

    // Child cannot spend from Owner's personal (non-shared) wallet
    const childPersonalWalletAttempt = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "10000.00",
          accountSourceId: ownerPersonalA.id,
        },
        childA.accessToken,
      ),
    );
    expect(childPersonalWalletAttempt.status).toBe(403);
    expect((await childPersonalWalletAttempt.json()).error.code).toBe(
      "ACCOUNT_VISIBILITY_DENIED",
    );

    // Child GET /api/v1/transactions sees ONLY Child's transaction
    const childListBody = await (
      await transactionsListGet(
        authGet("http://localhost/api/v1/transactions", childA.accessToken),
      )
    ).json();
    expect(childListBody.meta.total).toBe(1);
    expect(childListBody.data.map((t: { id: string }) => t.id)).toEqual([
      childTx.id,
    ]);

    // Child querying owner's memberId or reading ownerTx directly is denied
    const childQueryOwner = await transactionsListGet(
      authGet(
        `http://localhost/api/v1/transactions?memberId=${ownerA.memberId}`,
        childA.accessToken,
      ),
    );
    expect(childQueryOwner.status).toBe(403);

    const childReadOwnerTx = await transactionGet(
      authGet(
        `http://localhost/api/v1/transactions/${ownerTx.id}`,
        childA.accessToken,
      ),
      { params: Promise.resolve({ id: ownerTx.id }) },
    );
    expect(childReadOwnerTx.status).toBe(403);

    // Child cannot delete Owner's transaction
    const childDeleteOwnerTx = await transactionDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${ownerTx.id}`,
        "DELETE",
        undefined,
        childA.accessToken,
      ),
      { params: Promise.resolve({ id: ownerTx.id }) },
    );
    expect(childDeleteOwnerTx.status).toBe(403);

    // Spouse (visibleMemberIds: [ownerA, spouseA]) sees Owner + Spouse, NOT Child
    const spouseListBody = await (
      await transactionsListGet(
        authGet("http://localhost/api/v1/transactions", spouseA.accessToken),
      )
    ).json();
    const spouseVisibleTxIds = spouseListBody.data.map(
      (t: { id: string }) => t.id,
    );
    expect(spouseVisibleTxIds).toHaveLength(2);
    expect(spouseVisibleTxIds).toEqual(
      expect.arrayContaining([ownerTx.id, spouseTx.id]),
    );
    expect(spouseVisibleTxIds).not.toContain(childTx.id);

    // Owner A sees all 3 Household A transactions
    const ownerAListBody = await (
      await transactionsListGet(
        authGet("http://localhost/api/v1/transactions", ownerA.accessToken),
      )
    ).json();
    expect(ownerAListBody.meta.total).toBe(3);

    // Cross-tenant isolation: Household B sees 0 transactions and gets 404 on Household A's transaction
    const ownerBListBody = await (
      await transactionsListGet(
        authGet("http://localhost/api/v1/transactions", ownerB.accessToken),
      )
    ).json();
    expect(ownerBListBody.meta.total).toBe(0);
    expect(ownerBListBody.data).toEqual([]);

    expect(
      (
        await transactionGet(
          authGet(
            `http://localhost/api/v1/transactions/${ownerTx.id}`,
            ownerB.accessToken,
          ),
          { params: Promise.resolve({ id: ownerTx.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await transactionDelete(
          jsonRequest(
            `http://localhost/api/v1/transactions/${ownerTx.id}`,
            "DELETE",
            undefined,
            ownerB.accessToken,
          ),
          { params: Promise.resolve({ id: ownerTx.id }) },
        )
      ).status,
    ).toBe(404);
  });
});
