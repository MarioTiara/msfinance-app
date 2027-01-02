import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { PUT as budgetPut } from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as cronBillRemindersPost } from "@/app/api/v1/cron/bill-reminders/route";
import { POST as cronWeeklyDigestPost } from "@/app/api/v1/cron/weekly-digest/route";
import { POST as eventBudgetsCreatePost } from "@/app/api/v1/event-budgets/route";
import { POST as loansCreatePost } from "@/app/api/v1/loans/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { PATCH as notificationReadPatch } from "@/app/api/v1/notifications/[id]/read/route";
import { PATCH as notificationPatch } from "@/app/api/v1/notifications/[id]/route";
import {
  GET as notificationsListGet,
  PATCH as notificationsBulkPatch,
} from "@/app/api/v1/notifications/route";
import { POST as recurringRulesCreatePost } from "@/app/api/v1/recurring-rules/route";
import { POST as transactionsCreatePost } from "@/app/api/v1/transactions/route";
import { prisma } from "@/shared/db/prisma";

const TEST_CRON_SECRET = "msfinance-notification-cron-secret-2026";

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

async function createAccount(
  token: string,
  input: { name: string; type: string; balance: string },
): Promise<string> {
  const res = await accountsCreatePost(
    jsonRequest("http://localhost/api/v1/accounts", "POST", input, token),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data.id;
}

async function createExpenseCategory(
  token: string,
  name: string,
): Promise<string> {
  const res = await categoriesCreatePost(
    jsonRequest(
      "http://localhost/api/v1/categories",
      "POST",
      { type: "EXPENSE", name },
      token,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data.id;
}

async function createIncomeCategory(
  token: string,
  name: string,
): Promise<string> {
  const res = await categoriesCreatePost(
    jsonRequest(
      "http://localhost/api/v1/categories",
      "POST",
      { type: "INCOME", incomeClass: "ACTIVE", name },
      token,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data.id;
}

describe("Notification Engine & Secured Cron APIs (integration)", () => {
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
  });

  it("triggers 80% BUDGET_WARNING and >100% OVER_BUDGET alerts on expenses, isolates RAB expenses, enforces RBAC/tenant inbox isolation, and supports mark-as-read", async () => {
    const ownerA = await registerOwner("Family A", "owner-notif-a@example.com");
    const ownerB = await registerOwner("Family B", "owner-notif-b@example.com");

    const bankA = await createAccount(ownerA.accessToken, {
      name: "BCA Main",
      type: "BANK",
      balance: "10000000.00",
    });
    const groceriesCat = await createExpenseCategory(
      ownerA.accessToken,
      "Groceries",
    );
    const allowanceCat = await createExpenseCategory(
      ownerA.accessToken,
      "Allowance",
    );

    // Create an unrestricted spouse (has budgets) and a category-restricted child (only Allowance)
    const spouse = await createAndLoginMember(ownerA.accessToken, {
      name: "Spouse",
      email: "spouse-notif-a@example.com",
      allowedMenus: ["dashboard", "transactions", "budgets"],
      visibleMemberIds: [ownerA.memberId],
    });
    const child = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-notif-a@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
      isCategoryRestricted: true,
      allowedCategoryIds: [allowanceCat],
    });

    // Set April 2026 monthly budget: Groceries = 1,000,000
    const budgetRes = await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04",
        "PUT",
        {
          items: [
            { categoryId: groceriesCat, plannedAmount: "1000000.00" },
            { categoryId: allowanceCat, plannedAmount: "300000.00" },
          ],
        },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );
    expect(budgetRes.status).toBe(200);

    // 1. Expense = 700,000 (70%) -> no alert yet
    const tx1 = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-05T10:00:00.000Z",
          amount: "700000.00",
          categoryId: groceriesCat,
          accountSourceId: bankA,
          note: "Weekly supermarket",
        },
        ownerA.accessToken,
      ),
    );
    expect(tx1.status).toBe(201);

    const inboxAfter70 = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", ownerA.accessToken),
      )
    ).json();
    expect(inboxAfter70.data).toHaveLength(0);
    expect(inboxAfter70.meta.unreadCount).toBe(0);

    // 2. Event Budget (RAB) expense under Groceries = 500,000 -> isolated, MUST NOT trigger monthly budget alert
    const rabRes = await eventBudgetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/event-budgets",
        "POST",
        {
          name: "Eid Gathering",
          items: [{ itemName: "Food Supplies", plannedAmount: "1000000.00" }],
        },
        ownerA.accessToken,
      ),
    );
    expect(rabRes.status).toBe(201);
    const rabData = (await rabRes.json()).data;

    const rabExpense = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-06T10:00:00.000Z",
          amount: "500000.00",
          categoryId: groceriesCat,
          accountSourceId: bankA,
          eventBudgetId: rabData.id,
          eventBudgetItemId: rabData.items[0].id,
        },
        ownerA.accessToken,
      ),
    );
    expect(rabExpense.status).toBe(201);

    const inboxAfterRab = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", ownerA.accessToken),
      )
    ).json();
    expect(inboxAfterRab.data).toHaveLength(0);

    // 3. Regular Expense = 100,000 (cumulative 800,000 = 80%) -> triggers BUDGET_WARNING
    const tx2 = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-07T10:00:00.000Z",
          amount: "100000.00",
          categoryId: groceriesCat,
          accountSourceId: bankA,
        },
        ownerA.accessToken,
      ),
    );
    expect(tx2.status).toBe(201);

    // 4. Another regular Expense = 100,000 (cumulative 900,000 = 90%) -> idempotent, NO duplicate BUDGET_WARNING
    const tx3 = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-08T10:00:00.000Z",
          amount: "100000.00",
          categoryId: groceriesCat,
          accountSourceId: bankA,
        },
        ownerA.accessToken,
      ),
    );
    expect(tx3.status).toBe(201);

    // Owner and unrestricted Spouse receive exactly 1 BUDGET_WARNING; restricted Child & Owner B receive 0
    const ownerInboxWarn = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=BUDGET_WARNING",
          ownerA.accessToken,
        ),
      )
    ).json();
    expect(ownerInboxWarn.data).toHaveLength(1);
    expect(ownerInboxWarn.data[0].type).toBe("BUDGET_WARNING");
    expect(ownerInboxWarn.data[0].metadata.utilizationPercent).toBe(80);
    expect(ownerInboxWarn.meta.unreadCount).toBe(1);

    const spouseInboxWarn = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", spouse.accessToken),
      )
    ).json();
    expect(spouseInboxWarn.data).toHaveLength(1);
    expect(spouseInboxWarn.data[0].type).toBe("BUDGET_WARNING");

    const childInboxWarn = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", child.accessToken),
      )
    ).json();
    expect(childInboxWarn.data).toHaveLength(0);

    const ownerBInbox = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", ownerB.accessToken),
      )
    ).json();
    expect(ownerBInbox.data).toHaveLength(0);

    // 5. Regular Expense = 250,000 (cumulative 1,150,000 = 115%) -> triggers OVER_BUDGET
    const tx4 = await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-09T10:00:00.000Z",
          amount: "250000.00",
          categoryId: groceriesCat,
          accountSourceId: bankA,
        },
        ownerA.accessToken,
      ),
    );
    expect(tx4.status).toBe(201);

    const ownerInboxAll = await (
      await notificationsListGet(
        authGet("http://localhost/api/v1/notifications", ownerA.accessToken),
      )
    ).json();
    expect(ownerInboxAll.data).toHaveLength(2);
    expect(ownerInboxAll.meta.unreadCount).toBe(2);
    const overBudgetNotif = ownerInboxAll.data.find(
      (n: { type: string }) => n.type === "OVER_BUDGET",
    );
    expect(overBudgetNotif).toBeDefined();
    expect(overBudgetNotif.metadata.overBudgetAmount).toBe("150000.00");
    expect(overBudgetNotif.metadata.utilizationPercent).toBe(115);

    // 6. Cross-tenant & cross-member mark-as-read isolation
    const crossTenantRead = await notificationReadPatch(
      jsonRequest(
        `http://localhost/api/v1/notifications/${overBudgetNotif.id}/read`,
        "PATCH",
        undefined,
        ownerB.accessToken,
      ),
      { params: Promise.resolve({ id: overBudgetNotif.id }) },
    );
    expect(crossTenantRead.status).toBe(404);

    const crossMemberRead = await notificationReadPatch(
      jsonRequest(
        `http://localhost/api/v1/notifications/${overBudgetNotif.id}/read`,
        "PATCH",
        undefined,
        spouse.accessToken,
      ),
      { params: Promise.resolve({ id: overBudgetNotif.id }) },
    );
    expect(crossMemberRead.status).toBe(404);

    // 7. Owner marks single notification as read via /read, then toggles via /[id], then marks all read
    const readRes = await notificationReadPatch(
      jsonRequest(
        `http://localhost/api/v1/notifications/${overBudgetNotif.id}/read`,
        "PATCH",
        undefined,
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ id: overBudgetNotif.id }) },
    );
    expect(readRes.status).toBe(200);
    expect((await readRes.json()).data.isRead).toBe(true);

    const unreadOnly = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?isRead=false",
          ownerA.accessToken,
        ),
      )
    ).json();
    expect(unreadOnly.data).toHaveLength(1);
    expect(unreadOnly.meta.unreadCount).toBe(1);

    // Toggle unread -> read via PATCH /api/v1/notifications/[id]
    const toggleRes = await notificationPatch(
      jsonRequest(
        `http://localhost/api/v1/notifications/${overBudgetNotif.id}`,
        "PATCH",
        { isRead: false },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ id: overBudgetNotif.id }) },
    );
    expect(toggleRes.status).toBe(200);
    expect((await toggleRes.json()).data.isRead).toBe(false);

    // Bulk mark all read
    const bulkRes = await notificationsBulkPatch(
      jsonRequest(
        "http://localhost/api/v1/notifications",
        "PATCH",
        { markAllRead: true },
        ownerA.accessToken,
      ),
    );
    expect(bulkRes.status).toBe(200);
    const bulkBody = await bulkRes.json();
    expect(bulkBody.data.updatedCount).toBe(2);
    expect(bulkBody.data.unreadCount).toBe(0);
  });

  it("enforces CRON_SECRET and sends idempotent D-3 and D-1 bill reminders for unpaid loan installments and recurring bills", async () => {
    // 1. CRON_SECRET protection
    const missingAuth = await cronBillRemindersPost(
      new Request("http://localhost/api/v1/cron/bill-reminders", {
        method: "POST",
      }),
    );
    expect(missingAuth.status).toBe(401);

    const wrongAuth = await cronBillRemindersPost(
      jsonRequest(
        "http://localhost/api/v1/cron/bill-reminders",
        "POST",
        {},
        "wrong-secret",
      ),
    );
    expect(wrongAuth.status).toBe(401);

    // 2. Setup household with unpaid loans & recurring rules across D-1, D-2, D-3, D-4
    const owner = await registerOwner("Bill Family", "owner-bills@example.com");
    const bankId = await createAccount(owner.accessToken, {
      name: "Mandiri",
      type: "BANK",
      balance: "20000000.00",
    });
    const billCat = await createExpenseCategory(owner.accessToken, "Bills");
    const salaryCat = await createIncomeCategory(owner.accessToken, "Salary");

    // Create a fixed rate loan with startDate 2026-03-13 (first installment due 2026-04-13 = D-3 from 2026-04-10)
    const loanD3Res = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Motorcycle Loan",
          type: "BANK_LOAN",
          paymentScheme: "FIXED",
          principalAmount: "12000000.00",
          totalPayable: "13200000.00",
          tenorMonth: 12,
          dueDay: 13,
          startDate: "2026-03-13T00:00:00.000Z",
          categoryId: billCat,
        },
        owner.accessToken,
      ),
    );
    expect(loanD3Res.status).toBe(201);

    // Create another loan with first installment due 2026-04-11 (D-1 from 2026-04-10)
    const loanD1Res = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Laptop Installment",
          type: "OTHER",
          paymentScheme: "FIXED",
          principalAmount: "6000000.00",
          totalPayable: "6000000.00",
          tenorMonth: 6,
          dueDay: 11,
          startDate: "2026-03-11T00:00:00.000Z",
          categoryId: billCat,
        },
        owner.accessToken,
      ),
    );
    expect(loanD1Res.status).toBe(201);

    // Create a loan due 2026-04-12 (D-2 -> MUST NOT fire)
    const loanD2Res = await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Ignored D-2 Loan",
          type: "OTHER",
          paymentScheme: "FIXED",
          principalAmount: "3000000.00",
          totalPayable: "3000000.00",
          tenorMonth: 3,
          dueDay: 12,
          startDate: "2026-03-12T00:00:00.000Z",
          categoryId: billCat,
        },
        owner.accessToken,
      ),
    );
    expect(loanD2Res.status).toBe(201);

    // Create recurring EXPENSE bills on D-3 (2026-04-13) and D-1 (2026-04-11)
    const recD3Res = await recurringRulesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/recurring-rules",
        "POST",
        {
          name: "Fiber Internet",
          type: "EXPENSE",
          amount: "450000.00",
          categoryId: billCat,
          accountSourceId: bankId,
          frequency: "MONTHLY",
          nextRunDate: "2026-04-13T00:00:00.000Z",
          autoPost: false,
        },
        owner.accessToken,
      ),
    );
    expect(recD3Res.status).toBe(201);

    const recD1Res = await recurringRulesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/recurring-rules",
        "POST",
        {
          name: "Electricity Token",
          type: "EXPENSE",
          amount: "500000.00",
          categoryId: billCat,
          accountSourceId: bankId,
          frequency: "MONTHLY",
          nextRunDate: "2026-04-11T00:00:00.000Z",
          autoPost: true,
        },
        owner.accessToken,
      ),
    );
    expect(recD1Res.status).toBe(201);

    // Create recurring INCOME on D-1 -> MUST NOT trigger bill reminder
    const recIncomeRes = await recurringRulesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/recurring-rules",
        "POST",
        {
          name: "Monthly Salary",
          type: "INCOME",
          amount: "15000000.00",
          categoryId: salaryCat,
          accountDestId: bankId,
          frequency: "MONTHLY",
          nextRunDate: "2026-04-11T00:00:00.000Z",
          autoPost: true,
        },
        owner.accessToken,
      ),
    );
    expect(recIncomeRes.status).toBe(201);

    // 3. Execute cron at 2026-04-10T09:00:00.000Z
    const cronRes1 = await cronBillRemindersPost(
      jsonRequest(
        "http://localhost/api/v1/cron/bill-reminders",
        "POST",
        { asOf: "2026-04-10T09:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(cronRes1.status).toBe(200);
    const body1 = (await cronRes1.json()).data;

    // Expected: 2 loan installments (D-3 + D-1) + 2 recurring expense bills (D-3 + D-1) = 4 reminders
    expect(body1.remindersCreatedCount).toBe(4);
    expect(body1.remindersSkippedCount).toBe(0);
    expect(body1.emailsSentCount).toBe(4);
    expect(body1.failedCount).toBe(0);

    const windows = body1.results.map(
      (r: { sourceType: string; window: string }) =>
        `${r.sourceType}:${r.window}`,
    );
    expect(windows).toContain("LOAN_INSTALLMENT:D_3");
    expect(windows).toContain("LOAN_INSTALLMENT:D_1");
    expect(windows).toContain("RECURRING_BILL:D_3");
    expect(windows).toContain("RECURRING_BILL:D_1");

    // Verify in-app notifications inbox contains all 4 BILL_DUE notifications
    const inboxRes = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=BILL_DUE",
          owner.accessToken,
        ),
      )
    ).json();
    expect(inboxRes.data).toHaveLength(4);
    expect(inboxRes.meta.unreadCount).toBe(4);

    // 4. Re-run with same asOf -> 100% idempotent
    const cronRes2 = await cronBillRemindersPost(
      jsonRequest(
        "http://localhost/api/v1/cron/bill-reminders",
        "POST",
        { asOf: "2026-04-10T18:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(cronRes2.status).toBe(200);
    const body2 = (await cronRes2.json()).data;
    expect(body2.remindersCreatedCount).toBe(0);
    expect(body2.remindersSkippedCount).toBe(4);
    expect(body2.emailsSentCount).toBe(0);
  });

  it("enforces CRON_SECRET and sends idempotent household-isolated Weekly Financial Digests", async () => {
    // 1. CRON_SECRET protection
    const unauth = await cronWeeklyDigestPost(
      new Request("http://localhost/api/v1/cron/weekly-digest", {
        method: "POST",
      }),
    );
    expect(unauth.status).toBe(401);

    // 2. Setup Household A (with unrestricted spouse + restricted child) and Household B
    const ownerA = await registerOwner("Digest Family A", "digest-a@example.com");
    const ownerB = await registerOwner("Digest Family B", "digest-b@example.com");

    const bankA = await createAccount(ownerA.accessToken, {
      name: "BCA A",
      type: "BANK",
      balance: "15000000.00",
    });
    const foodCatA = await createExpenseCategory(ownerA.accessToken, "Food");
    const transportCatA = await createExpenseCategory(
      ownerA.accessToken,
      "Transport",
    );

    const spouseA = await createAndLoginMember(ownerA.accessToken, {
      name: "Spouse A",
      email: "spouse-digest-a@example.com",
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: [ownerA.memberId],
    });
    const childA = await createAndLoginMember(ownerA.accessToken, {
      name: "Child A",
      email: "child-digest-a@example.com",
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: [],
      isCategoryRestricted: true,
      allowedCategoryIds: [foodCatA],
    });

    // Budget for 2026-04 in Household A
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04",
        "PUT",
        {
          items: [
            { categoryId: foodCatA, plannedAmount: "2000000.00" },
            { categoryId: transportCatA, plannedAmount: "500000.00" },
          ],
        },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );

    // Log week-to-date expense in 2026-W15 (Mon 2026-04-06 .. Sun 2026-04-12)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          date: "2026-04-08T10:00:00.000Z",
          amount: "600000.00",
          categoryId: foodCatA,
          accountSourceId: bankA,
        },
        ownerA.accessToken,
      ),
    );

    // Upcoming recurring bill on 2026-04-15 (within 7 days of 2026-04-12)
    await recurringRulesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/recurring-rules",
        "POST",
        {
          name: "Water Bill",
          type: "EXPENSE",
          amount: "150000.00",
          categoryId: foodCatA,
          accountSourceId: bankA,
          frequency: "MONTHLY",
          nextRunDate: "2026-04-15T00:00:00.000Z",
          autoPost: false,
        },
        ownerA.accessToken,
      ),
    );

    // Run weekly digest cron on Sunday 2026-04-12
    const cron1 = await cronWeeklyDigestPost(
      jsonRequest(
        "http://localhost/api/v1/cron/weekly-digest",
        "POST",
        { asOf: "2026-04-12T12:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(cron1.status).toBe(200);
    const body1 = (await cron1.json()).data;

    expect(body1.weekKey).toBe("2026-W15");
    expect(body1.householdsEvaluated).toBe(2);
    // Recipients: Owner A + Spouse A + Owner B = 3 (Child A excluded due to category restriction!)
    expect(body1.digestsSentCount).toBe(3);
    expect(body1.digestsSkippedCount).toBe(0);

    // Verify Owner A's digest metadata
    const ownerADigestInbox = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=WEEKLY_DIGEST",
          ownerA.accessToken,
        ),
      )
    ).json();
    expect(ownerADigestInbox.data).toHaveLength(1);
    const metaA = ownerADigestInbox.data[0].metadata;
    expect(metaA.weekKey).toBe("2026-W15");
    expect(metaA.weeklySpent).toBe("600000.00");
    expect(metaA.topBudgetCategories).toHaveLength(2);
    expect(metaA.upcomingBills).toHaveLength(1);
    expect(metaA.upcomingBills[0].name).toBe("Water Bill");

    // Verify Spouse A received it, Child A did NOT, and Owner B has isolated zero spending
    const spouseADigestInbox = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=WEEKLY_DIGEST",
          spouseA.accessToken,
        ),
      )
    ).json();
    expect(spouseADigestInbox.data).toHaveLength(1);

    const childADigestInbox = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=WEEKLY_DIGEST",
          childA.accessToken,
        ),
      )
    ).json();
    expect(childADigestInbox.data).toHaveLength(0);

    const ownerBDigestInbox = await (
      await notificationsListGet(
        authGet(
          "http://localhost/api/v1/notifications?type=WEEKLY_DIGEST",
          ownerB.accessToken,
        ),
      )
    ).json();
    expect(ownerBDigestInbox.data).toHaveLength(1);
    expect(ownerBDigestInbox.data[0].metadata.weeklySpent).toBe("0.00");
    expect(ownerBDigestInbox.data[0].metadata.upcomingBills).toHaveLength(0);

    // Re-running within same ISO week is idempotent
    const cron2 = await cronWeeklyDigestPost(
      jsonRequest(
        "http://localhost/api/v1/cron/weekly-digest",
        "POST",
        { asOf: "2026-04-12T20:00:00.000Z" },
        TEST_CRON_SECRET,
      ),
    );
    expect(cron2.status).toBe(200);
    const body2 = (await cron2.json()).data;
    expect(body2.digestsSentCount).toBe(0);
    expect(body2.digestsSkippedCount).toBe(3);
  });
});
