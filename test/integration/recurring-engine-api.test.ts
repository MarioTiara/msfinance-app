import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DELETE as accountArchiveDelete } from "@/app/api/v1/accounts/[id]/route";
import {
  GET as accountsListGet,
  POST as accountsCreatePost,
} from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { PUT as budgetPut } from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as cronRecurringPost } from "@/app/api/v1/cron/recurring/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { POST as recurringConfirmPost } from "@/app/api/v1/recurring-rules/[id]/confirm/route";
import {
  DELETE as recurringRuleDelete,
  GET as recurringRuleGet,
  PATCH as recurringRulePatch,
} from "@/app/api/v1/recurring-rules/[id]/route";
import {
  GET as recurringRulesListGet,
  POST as recurringRulesCreatePost,
} from "@/app/api/v1/recurring-rules/route";
import { GET as transactionsListGet } from "@/app/api/v1/transactions/route";
import { prisma } from "@/shared/db/prisma";

const TEST_CRON_SECRET = "msfinance-test-cron-secret-2026";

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

function authGet(url: string, token?: string): Request {
  const headers: Record<string, string> = {};
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return new Request(url, {
    method: "GET",
    headers,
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

describe("Recurring Transactions Engine & Secured Cron API (integration)", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(async () => {
    process.env.CRON_SECRET = TEST_CRON_SECRET;
    await prisma.household.deleteMany();
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("enforces CRON_SECRET Bearer protection on POST /api/v1/cron/recurring", async () => {
    // Missing header -> 401
    const noAuthRes = await cronRecurringPost(
      jsonRequest("http://localhost/api/v1/cron/recurring", "POST", {}),
    );
    expect(noAuthRes.status).toBe(401);
    expect((await noAuthRes.json()).error.code).toBe("CRON_UNAUTHORIZED");

    // Wrong token -> 401
    const wrongAuthRes = await cronRecurringPost(
      jsonRequest(
        "http://localhost/api/v1/cron/recurring",
        "POST",
        {},
        "wrong-token",
      ),
    );
    expect(wrongAuthRes.status).toBe(401);

    // Valid CRON_SECRET -> 200
    const okRes = await cronRecurringPost(
      jsonRequest(
        "http://localhost/api/v1/cron/recurring",
        "POST",
        { asOf: "2026-04-01T00:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.success).toBe(true);
    expect(body.data.evaluatedCount).toBe(0);
  });

  it("supports full CRUD, auto_post execution with budget auto-carryover, idempotent cron re-runs, and confirm-first workflow", async () => {
    const owner = await registerOwner(
      "Automation Family",
      "auto-owner@example.com",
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
              balance: "10000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const pocket = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Emergency Pocket",
              type: "POCKET",
              isShared: true,
              isEmergencyFund: true,
              balance: "5000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const salaryCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Monthly Salary", type: "INCOME", incomeClass: "ACTIVE" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const internetCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Internet & WiFi", type: "EXPENSE" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Seed 2026-03 budget so 2026-04 recurring EXPENSE triggers Auto-Carryover
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-03",
        "PUT",
        {
          items: [{ categoryId: internetCat.id, plannedAmount: "500000.00" }],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-03" }) },
    );

    // 1. Create MONTHLY auto_post INCOME rule (due 2026-04-01)
    const salaryRuleRes = await recurringRulesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/recurring-rules",
        "POST",
        {
          name: "Gaji Bulanan",
          type: "INCOME",
          amount: "20000000.00",
          categoryId: salaryCat.id,
          accountDestId: bank.id,
          frequency: "MONTHLY",
          nextRunDate: "2026-04-01T00:00:00.000Z",
          autoPost: true,
        },
        owner.accessToken,
      ),
    );
    expect(salaryRuleRes.status).toBe(201);
    const salaryRule = (await salaryRuleRes.json()).data;

    // 2. Create WEEKLY auto_post EXPENSE rule (due 2026-04-01)
    const internetRule = (
      await (
        await recurringRulesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/recurring-rules",
            "POST",
            {
              name: "Weekly WiFi",
              type: "EXPENSE",
              amount: "450000.00",
              categoryId: internetCat.id,
              accountSourceId: bank.id,
              frequency: "WEEKLY",
              nextRunDate: "2026-04-01T00:00:00.000Z",
              autoPost: true,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 3. Create MONTHLY confirm-first (autoPost: false) SAVING rule (due 2026-04-01)
    const confirmSavingRule = (
      await (
        await recurringRulesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/recurring-rules",
            "POST",
            {
              name: "Manual Savings Allocation",
              type: "SAVING",
              amount: "2000000.00",
              accountSourceId: bank.id,
              accountDestId: pocket.id,
              frequency: "MONTHLY",
              nextRunDate: "2026-04-01T00:00:00.000Z",
              autoPost: false,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 4. Create YEARLY future rule (not due on 2026-04-01)
    const futureTaxRule = (
      await (
        await recurringRulesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/recurring-rules",
            "POST",
            {
              name: "Annual Vehicle Tax",
              type: "EXPENSE",
              amount: "3000000.00",
              categoryId: internetCat.id,
              accountSourceId: bank.id,
              frequency: "YEARLY",
              nextRunDate: "2026-08-01T00:00:00.000Z",
              autoPost: true,
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Verify GET list & PATCH update
    const listRes = await recurringRulesListGet(
      authGet("http://localhost/api/v1/recurring-rules", owner.accessToken),
    );
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).data).toHaveLength(4);

    const patchRes = await recurringRulePatch(
      jsonRequest(
        `http://localhost/api/v1/recurring-rules/${futureTaxRule.id}`,
        "PATCH",
        { amount: "3200000.00", note: "Updated STNK estimate" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: futureTaxRule.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).data.amount).toBe("3200000.00");

    // 5. Execute Cron Run #1 (asOf = 2026-04-01)
    const cronRun1 = (
      await (
        await cronRecurringPost(
          jsonRequest(
            "http://localhost/api/v1/cron/recurring",
            "POST",
            { asOf: "2026-04-01T12:00:00.000Z" },
            TEST_CRON_SECRET,
          ),
        )
      ).json()
    ).data;

    expect(cronRun1.evaluatedCount).toBe(3);
    expect(cronRun1.autoPostedCount).toBe(2);
    expect(cronRun1.remindersCreatedCount).toBe(1);
    expect(cronRun1.failedCount).toBe(0);

    // Check nextRunDate advancement:
    // Salary (MONTHLY): 2026-04-01 -> 2026-05-01
    // Internet (WEEKLY): 2026-04-01 -> 2026-04-08
    // Confirm Saving (autoPost=false): stays 2026-04-01 until confirmed!
    const salaryAfter = (
      await (
        await recurringRuleGet(
          authGet(
            `http://localhost/api/v1/recurring-rules/${salaryRule.id}`,
            owner.accessToken,
          ),
          { params: Promise.resolve({ id: salaryRule.id }) },
        )
      ).json()
    ).data;
    expect(salaryAfter.nextRunDate).toBe("2026-05-01T00:00:00.000Z");

    const internetAfter = (
      await (
        await recurringRuleGet(
          authGet(
            `http://localhost/api/v1/recurring-rules/${internetRule.id}`,
            owner.accessToken,
          ),
          { params: Promise.resolve({ id: internetRule.id }) },
        )
      ).json()
    ).data;
    expect(internetAfter.nextRunDate).toBe("2026-04-08T00:00:00.000Z");

    // Verify 2026-04 MonthlyBudget was auto-carried-over from 2026-03 by recurring EXPENSE
    const aprilBudget = await prisma.monthlyBudget.findFirst({
      where: { householdId: owner.householdId, periodYm: "2026-04" },
    });
    expect(aprilBudget).not.toBeNull();
    expect(aprilBudget?.sourcePeriodYm).toBe("2026-03");

    // Verify wallet balance: 10M + 20M (salary) - 450k (wifi) = 29,550,000
    const accountsAfterRun1 = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", owner.accessToken),
        )
      ).json()
    ).data;
    const bankAfterRun1 = accountsAfterRun1.find(
      (a: { id: string }) => a.id === bank.id,
    );
    expect(bankAfterRun1.balance).toBe("29550000.00");

    // 6. Execute Cron Run #2 with SAME asOf -> MUST BE 100% IDEMPOTENT!
    const cronRun2 = (
      await (
        await cronRecurringPost(
          jsonRequest(
            "http://localhost/api/v1/cron/recurring",
            "POST",
            { asOf: "2026-04-01T12:00:00.000Z" },
            TEST_CRON_SECRET,
          ),
        )
      ).json()
    ).data;
    expect(cronRun2.evaluatedCount).toBe(1); // Only the unconfirmed confirm-first rule is still due
    expect(cronRun2.autoPostedCount).toBe(0);
    expect(cronRun2.remindersCreatedCount).toBe(0);
    expect(cronRun2.remindersSkippedCount).toBe(1);

    // Still only 2 transactions in ledger and 1 reminder notification
    const txsBeforeConfirm = (
      await (
        await transactionsListGet(
          authGet("http://localhost/api/v1/transactions", owner.accessToken),
        )
      ).json()
    ).data;
    expect(txsBeforeConfirm).toHaveLength(2);

    const remindersBeforeConfirm = await prisma.notification.findMany({
      where: { householdId: owner.householdId, type: "RECURRING_REMINDER" },
    });
    expect(remindersBeforeConfirm).toHaveLength(1);
    expect(remindersBeforeConfirm[0]?.isRead).toBe(false);

    // 7. User confirms confirm-first SAVING rule with override amount 2,500,000
    const confirmRes = await recurringConfirmPost(
      jsonRequest(
        `http://localhost/api/v1/recurring-rules/${confirmSavingRule.id}/confirm`,
        "POST",
        { amount: "2500000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: confirmSavingRule.id }) },
    );
    expect(confirmRes.status).toBe(200);
    const confirmBody = (await confirmRes.json()).data;
    expect(confirmBody.transaction.type).toBe("SAVING");
    expect(confirmBody.transaction.amount).toBe("2500000.00");
    expect(confirmBody.nextRunDate).toBe("2026-05-01T00:00:00.000Z");

    // Verify balances updated atomically & reminder marked read
    const accountsAfterConfirm = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", owner.accessToken),
        )
      ).json()
    ).data;
    expect(
      accountsAfterConfirm.find((a: { id: string }) => a.id === bank.id)
        .balance,
    ).toBe("27050000.00");
    expect(
      accountsAfterConfirm.find((a: { id: string }) => a.id === pocket.id)
        .balance,
    ).toBe("7500000.00");

    const remindersAfterConfirm = await prisma.notification.findMany({
      where: { householdId: owner.householdId, type: "RECURRING_REMINDER" },
    });
    expect(remindersAfterConfirm[0]?.isRead).toBe(true);

    // 8. Delete future rule
    const delRes = await recurringRuleDelete(
      jsonRequest(
        `http://localhost/api/v1/recurring-rules/${futureTaxRule.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: futureTaxRule.id }) },
    );
    expect(delRes.status).toBe(200);
    expect(
      (
        await (
          await recurringRulesListGet(
            authGet("http://localhost/api/v1/recurring-rules", owner.accessToken),
          )
        ).json()
      ).data,
    ).toHaveLength(3);
  });

  it("isolates per-household failures during cron (atomic rollback) and enforces strict multi-tenant & RBAC isolation", async () => {
    const ownerA = await registerOwner("Household A", "a-rec@example.com");
    const ownerB = await registerOwner("Household B", "b-rec@example.com");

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
              balance: "5000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const bankB = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Bank B",
              type: "BANK",
              isShared: true,
              balance: "5000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    const ruleA = (
      await (
        await recurringRulesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/recurring-rules",
            "POST",
            {
              name: "Rule A (will archive bank)",
              type: "EXPENSE",
              amount: "1000000.00",
              accountSourceId: bankA.id,
              frequency: "MONTHLY",
              nextRunDate: "2026-05-01T00:00:00.000Z",
              autoPost: true,
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const ruleB = (
      await (
        await recurringRulesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/recurring-rules",
            "POST",
            {
              name: "Rule B (healthy)",
              type: "INCOME",
              amount: "3000000.00",
              accountDestId: bankB.id,
              frequency: "MONTHLY",
              nextRunDate: "2026-05-01T00:00:00.000Z",
              autoPost: true,
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // Cross-tenant isolation: Owner A cannot access/modify/confirm/delete Rule B
    expect(
      (
        await recurringRuleGet(
          authGet(
            `http://localhost/api/v1/recurring-rules/${ruleB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: ruleB.id }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await recurringRulePatch(
          jsonRequest(
            `http://localhost/api/v1/recurring-rules/${ruleB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: ruleB.id }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await recurringConfirmPost(
          jsonRequest(
            `http://localhost/api/v1/recurring-rules/${ruleB.id}/confirm`,
            "POST",
            {},
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: ruleB.id }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await recurringRuleDelete(
          jsonRequest(
            `http://localhost/api/v1/recurring-rules/${ruleB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: ruleB.id }) },
        )
      ).status,
    ).toBe(404);

    // RBAC: Member without "transactions" menu gets 403
    const memberNoTx = await createAndLoginMember(ownerA.accessToken, {
      name: "Viewer",
      email: "viewer-rec@example.com",
      allowedMenus: ["dashboard"],
      visibleMemberIds: [],
    });
    expect(
      (
        await recurringRulesListGet(
          authGet("http://localhost/api/v1/recurring-rules", memberNoTx.accessToken),
        )
      ).status,
    ).toBe(403);

    // RBAC: Member with "transactions" cannot modify/delete Owner's rule
    const memberWithTx = await createAndLoginMember(ownerA.accessToken, {
      name: "Member",
      email: "member-rec@example.com",
      allowedMenus: ["transactions"],
      visibleMemberIds: [],
    });
    expect(
      (
        await recurringRulePatch(
          jsonRequest(
            `http://localhost/api/v1/recurring-rules/${ruleA.id}`,
            "PATCH",
            { name: "Unauthorized Edit" },
            memberWithTx.accessToken,
          ),
          { params: Promise.resolve({ id: ruleA.id }) },
        )
      ).status,
    ).toBe(403);

    // Archive Bank A so Rule A fails during cron -> Rule A must roll back its nextRunDate,
    // while Household B's Rule B still auto-posts normally!
    await accountArchiveDelete(
      jsonRequest(
        `http://localhost/api/v1/accounts/${bankA.id}`,
        "DELETE",
        undefined,
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ id: bankA.id }) },
    );

    const cronRes = await cronRecurringPost(
      jsonRequest(
        "http://localhost/api/v1/cron/recurring",
        "POST",
        { asOf: "2026-05-01T00:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(cronRes.status).toBe(200);
    const cronData = (await cronRes.json()).data;

    expect(cronData.evaluatedCount).toBe(2);
    expect(cronData.failedCount).toBe(1);
    expect(cronData.autoPostedCount).toBe(1);

    // Rule A rolled back: nextRunDate still 2026-05-01
    const ruleAAfter = (
      await (
        await recurringRuleGet(
          authGet(
            `http://localhost/api/v1/recurring-rules/${ruleA.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: ruleA.id }) },
        )
      ).json()
    ).data;
    expect(ruleAAfter.nextRunDate).toBe("2026-05-01T00:00:00.000Z");

    // Rule B succeeded: nextRunDate advanced to 2026-06-01 & Bank B balance = 8M
    const ruleBAfter = (
      await (
        await recurringRuleGet(
          authGet(
            `http://localhost/api/v1/recurring-rules/${ruleB.id}`,
            ownerB.accessToken,
          ),
          { params: Promise.resolve({ id: ruleB.id }) },
        )
      ).json()
    ).data;
    expect(ruleBAfter.nextRunDate).toBe("2026-06-01T00:00:00.000Z");

    const accountsB = (
      await (
        await accountsListGet(
          authGet("http://localhost/api/v1/accounts", ownerB.accessToken),
        )
      ).json()
    ).data;
    expect(accountsB[0].balance).toBe("8000000.00");
  });
});
