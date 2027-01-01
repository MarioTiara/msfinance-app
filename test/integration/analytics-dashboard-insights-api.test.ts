import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { GET as dashboardGet } from "@/app/api/v1/analytics/dashboard/route";
import { GET as insightsGet } from "@/app/api/v1/analytics/insights/route";
import { PUT as marketValuesUpsertPut } from "@/app/api/v1/asset-market-values/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { PUT as budgetPut } from "@/app/api/v1/budgets/[periodYm]/route";
import { POST as categoriesCreatePost } from "@/app/api/v1/categories/route";
import { POST as eventBudgetsCreatePost } from "@/app/api/v1/event-budgets/route";
import { POST as investmentsCreatePost } from "@/app/api/v1/investments/route";
import { POST as payInstallmentPost } from "@/app/api/v1/loans/[id]/installments/[installmentId]/pay/route";
import { POST as loansCreatePost } from "@/app/api/v1/loans/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { POST as physicalAssetsCreatePost } from "@/app/api/v1/physical-assets/route";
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
      name: "Mario",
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

describe("GET /api/v1/analytics/dashboard & /api/v1/analytics/insights (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("computes Rule-Based Insights (80%+ warning, over-budget, Savings Ratio, DSR) and full Family Dashboard aggregations end-to-end", async () => {
    const owner = await registerOwner(
      "Keluarga Mario & Sintia",
      "dash-owner@example.com",
    );

    // Accounts
    const mainBank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BRI Utama",
              type: "BANK",
              isShared: true,
              balance: "50000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const emergencyPocket = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "bluGether Darurat",
              type: "POCKET",
              isShared: true,
              isEmergencyFund: true,
              balance: "30000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Categories
    const salaryCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Gaji", type: "INCOME", incomeClass: "ACTIVE" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const transportCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Transportasi", type: "EXPENSE" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const diningCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Makan di Luar", type: "EXPENSE" },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Physical Asset: 50,000,000
    await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "PROPERTY",
          name: "Apartment Deposit",
          acquisitionValue: "50000000.00",
          currentValue: "50000000.00",
        },
        owner.accessToken,
      ),
    );

    // Investment: BUY 10 lots BBCA @ 10,000 = 10M in 2026-03, market value = 12,000 => 12M current value
    await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "BUY",
          units: 10,
          unitPrice: "10000.00",
          fee: "0.00",
          accountSourceId: mainBank.id,
          date: "2026-03-05T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    await marketValuesUpsertPut(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "PUT",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          currentPrice: "12000.00",
        },
        owner.accessToken,
      ),
    );

    // Monthly Budget for 2026-04:
    // Transportasi: 2,000,000 (we'll spend 1,700,000 => 85% WARNING)
    // Makan di Luar: 1,000,000 (we'll spend 1,300,000 => 130% OVER_BUDGET CRITICAL)
    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-04",
        "PUT",
        {
          items: [
            { categoryId: transportCat.id, plannedAmount: "2000000.00" },
            { categoryId: diningCat.id, plannedAmount: "1000000.00" },
          ],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-04" }) },
    );

    // Event RAB (must stay isolated from regular monthly expense charts)
    const rab = (
      await (
        await eventBudgetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/event-budgets",
            "POST",
            {
              name: "Holiday RAB",
              items: [{ itemName: "Tickets", plannedAmount: "5000000.00" }],
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Loan with 3,500,000 installment (> 30% of 10M income => DSR 35% WARNING)
    const loan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Car Loan",
              type: "BANK_LOAN",
              paymentScheme: "FIXED",
              principalAmount: "14000000.00",
              totalPayable: "14000000.00",
              tenorMonth: 4,
              startDate: "2026-04-01T00:00:00.000Z",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 2026-03 baseline flow for multi-month trend
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "10000000.00",
          categoryId: salaryCat.id,
          accountDestId: mainBank.id,
          date: "2026-03-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "4000000.00",
          categoryId: transportCat.id,
          accountSourceId: mainBank.id,
          date: "2026-03-10T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // 2026-04 flows:
    // Income: 10,000,000
    // Regular Expense: Transport 1,700,000 (85%) + Dining 1,300,000 (130%) = 3,000,000
    // RAB Expense: 4,000,000 (isolated)
    // Saving: 1,500,000 => Savings Ratio = 15% (< 20% WARNING)
    // Debt Payment: 3,500,000 => DSR = 35% (>= 30% WARNING)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "10000000.00",
          categoryId: salaryCat.id,
          accountDestId: mainBank.id,
          date: "2026-04-01T00:00:00.000Z",
          note: "Gaji April",
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "1700000.00",
          categoryId: transportCat.id,
          accountSourceId: mainBank.id,
          date: "2026-04-08T00:00:00.000Z",
          note: "Pertamax & Tol",
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "1300000.00",
          categoryId: diningCat.id,
          accountSourceId: mainBank.id,
          date: "2026-04-12T00:00:00.000Z",
          note: "Family Dinner",
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "4000000.00",
          categoryId: transportCat.id,
          accountSourceId: mainBank.id,
          eventBudgetId: rab.id,
          date: "2026-04-14T00:00:00.000Z",
          note: "Holiday Flight",
        },
        owner.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "SAVING",
          amount: "1500000.00",
          accountSourceId: mainBank.id,
          accountDestId: emergencyPocket.id,
          date: "2026-04-15T00:00:00.000Z",
          note: "Dana Darurat Bulanan",
        },
        owner.accessToken,
      ),
    );
    await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${loan.id}/installments/${loan.installments[0].id}/pay`,
        "POST",
        {
          accountSourceId: mainBank.id,
          date: "2026-04-18T00:00:00.000Z",
        },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: loan.id,
          installmentId: loan.installments[0].id,
        }),
      },
    );

    // Seed 2 unread notifications for owner
    await prisma.notification.createMany({
      data: [
        {
          householdId: owner.householdId,
          memberId: owner.memberId,
          type: "BUDGET_WARNING",
          title: "Budget 85%",
          message: "Transportasi reached 85%",
          isRead: false,
        },
        {
          householdId: owner.householdId,
          memberId: owner.memberId,
          type: "OVER_BUDGET",
          title: "Over Budget",
          message: "Makan di Luar exceeded 100%",
          isRead: false,
        },
        {
          householdId: owner.householdId,
          memberId: owner.memberId,
          type: "BILL_DUE",
          title: "Old Read Notice",
          message: "Already read",
          isRead: true,
        },
      ],
    });

    // 1. Verify GET /api/v1/analytics/insights?period=2026-04
    const insightsRes = await insightsGet(
      authGet(
        "http://localhost/api/v1/analytics/insights?period=2026-04",
        owner.accessToken,
      ),
    );
    expect(insightsRes.status).toBe(200);
    const insightsBody = (await insightsRes.json()).data;

    expect(insightsBody.periodYm).toBe("2026-04");
    const codes = insightsBody.insights.map((i: { code: string }) => i.code);
    expect(codes).toContain("CATEGORY_OVER_BUDGET");
    expect(codes).toContain("CATEGORY_BUDGET_WARNING");
    expect(codes).toContain("SAVINGS_RATIO_LOW");
    expect(codes).toContain("DSR_HIGH");

    const overBudgetAlert = insightsBody.insights.find(
      (i: { code: string }) => i.code === "CATEGORY_OVER_BUDGET",
    );
    expect(overBudgetAlert.severity).toBe("CRITICAL");
    expect(overBudgetAlert.metadata.categoryName).toBe("Makan di Luar");
    expect(overBudgetAlert.metadata.utilizationPercent).toBe(130);
    expect(overBudgetAlert.metadata.overBudgetPercent).toBe(30);

    const budgetWarningAlert = insightsBody.insights.find(
      (i: { code: string }) => i.code === "CATEGORY_BUDGET_WARNING",
    );
    expect(budgetWarningAlert.severity).toBe("WARNING");
    expect(budgetWarningAlert.metadata.categoryName).toBe("Transportasi");
    expect(budgetWarningAlert.metadata.utilizationPercent).toBe(85);

    // 2. Verify GET /api/v1/analytics/dashboard?period=2026-04&trendMonths=3&recentLimit=4
    const dashRes = await dashboardGet(
      authGet(
        "http://localhost/api/v1/analytics/dashboard?period=2026-04&trendMonths=3&recentLimit=4",
        owner.accessToken,
      ),
    );
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()).data;

    expect(dash.householdName).toBe("Keluarga Mario & Sintia");
    expect(dash.periodYm).toBe("2026-04");
    expect(dash.unreadNotificationsCount).toBe(2);

    // Net Worth breakdown:
    // mainBank: 50M - 10M(invest) + 10M(mar inc) - 4M(mar exp) + 10M(apr inc) - 1.7M - 1.3M - 4M(rab) - 1.5M(sav) - 3.5M(debt) = 44M
    // emergencyPocket: 30M + 1.5M = 31.5M
    // Cash & Bank = 75.5M; Investments = 12M => Liquid = 87.5M; Physical = 50M => Total Assets = 137.5M
    // Remaining Debt = 10.5M => Net Worth = 127M
    expect(dash.netWorth.liquidAssets.amount).toBe("87500000.00");
    expect(dash.netWorth.physicalAssets.amount).toBe("50000000.00");
    expect(dash.netWorth.totalAssets).toBe("137500000.00");
    expect(dash.netWorth.totalRemainingDebt).toBe("10500000.00");
    expect(dash.netWorth.totalNetWorth).toBe("127000000.00");
    expect(
      Math.round(
        (dash.netWorth.liquidAssets.sharePercent +
          dash.netWorth.physicalAssets.sharePercent) *
          100,
      ) / 100,
    ).toBe(100);
    expect(dash.netWorth.monthOverMonthChangePercent).not.toBeNull();

    // Cash Flow Strip (RAB 4M isolated from regular expenses!)
    expect(dash.cashFlow.totalIncome).toBe("10000000.00");
    expect(dash.cashFlow.totalExpenses).toBe("3000000.00");
    expect(dash.cashFlow.remainingSpendableBalance).toBe("7000000.00");

    // Compact 7 ratios
    expect(dash.ratiosSummary.items).toHaveLength(7);
    expect(dash.ratiosSummary.items.map((r: { key: string }) => r.key)).toEqual([
      "savings_ratio",
      "debt_service_ratio",
      "expense_ratio",
      "emergency_fund_ratio",
      "investment_ratio",
      "cash_flow_ratio",
      "liquidity_ratio",
    ]);

    // Prioritized top insights (CRITICAL first)
    expect(dash.topInsights.length).toBeGreaterThan(0);
    expect(dash.topInsights[0].severity).toBe("CRITICAL");

    // Recent transactions snapshot (4 latest, with memberName & accountName)
    expect(dash.recentTransactions).toHaveLength(4);
    expect(dash.recentTransactions[0].memberName).toBe("Mario");
    expect(dash.recentTransactions[0].accountName).toBe("BRI Utama");

    // Supporting charts
    expect(dash.charts.budgetVsActual.totalPlanned).toBe("3000000.00");
    expect(dash.charts.budgetVsActual.totalActual).toBe("3000000.00");
    expect(dash.charts.budgetVsActual.items).toHaveLength(2);

    expect(
      dash.charts.incomeVsExpenseTrend.map(
        (p: { periodYm: string }) => p.periodYm,
      ),
    ).toEqual(["2026-02", "2026-03", "2026-04"]);
    expect(dash.charts.incomeVsExpenseTrend[1].totalIncome).toBe("10000000.00");
    expect(dash.charts.incomeVsExpenseTrend[1].totalExpenses).toBe("4000000.00");
    expect(dash.charts.incomeVsExpenseTrend[2].totalExpenses).toBe("3000000.00");

    expect(dash.charts.expenseDistributionByCategory.totalExpenses).toBe(
      "3000000.00",
    );
    expect(dash.charts.expenseDistributionByCategory.items).toHaveLength(2);
    expect(dash.charts.expenseDistributionByCategory.items[0].categoryName).toBe(
      "Transportasi",
    );
    expect(dash.charts.expenseDistributionByCategory.items[0].amount).toBe(
      "1700000.00",
    );

    // Invalid period query returns 400
    const badDashRes = await dashboardGet(
      authGet(
        "http://localhost/api/v1/analytics/dashboard?period=invalid",
        owner.accessToken,
      ),
    );
    expect(badDashRes.status).toBe(400);
  });

  it("enforces authentication, multi-tenant household isolation, menu RBAC, and granular member/category visibility", async () => {
    expect(
      (
        await dashboardGet(
          authGet("http://localhost/api/v1/analytics/dashboard?period=2026-05"),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await insightsGet(
          authGet("http://localhost/api/v1/analytics/insights?period=2026-05"),
        )
      ).status,
    ).toBe(401);

    const ownerA = await registerOwner("Household A", "a-dash@example.com");
    const ownerB = await registerOwner("Household B", "b-dash@example.com");

    // Household A setup
    const sharedBankA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Shared A",
              type: "BANK",
              isShared: true,
              balance: "10000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const personalBankA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Owner Personal A",
              type: "BANK",
              isShared: false,
              ownerMemberId: ownerA.memberId,
              balance: "80000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const allowedCatA = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Allowance", type: "EXPENSE" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const secretCatA = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            { name: "Secret Family", type: "EXPENSE" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    await budgetPut(
      jsonRequest(
        "http://localhost/api/v1/budgets/2026-05",
        "PUT",
        {
          items: [
            { categoryId: allowedCatA.id, plannedAmount: "1000000.00" },
            { categoryId: secretCatA.id, plannedAmount: "1000000.00" },
          ],
        },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ periodYm: "2026-05" }) },
    );

    // Owner overspends secretCatA (2M / 1M = 200% over-budget)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "2000000.00",
          categoryId: secretCatA.id,
          accountSourceId: personalBankA.id,
          date: "2026-05-05T00:00:00.000Z",
          note: "Owner Private Spend",
        },
        ownerA.accessToken,
      ),
    );

    // Household B massive wealth & transactions (must never leak to A)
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
              balance: "500000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "250000000.00",
          accountDestId: bankB.id,
          date: "2026-05-01T00:00:00.000Z",
        },
        ownerB.accessToken,
      ),
    );

    // 1. Household A Owner sees ONLY Household A
    const dashA = (
      await (
        await dashboardGet(
          authGet(
            "http://localhost/api/v1/analytics/dashboard?period=2026-05",
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(dashA.householdId).toBe(ownerA.householdId);
    expect(dashA.cashFlow.totalIncome).toBe("0.00");
    expect(dashA.cashFlow.totalExpenses).toBe("2000000.00");
    expect(dashA.netWorth.totalNetWorth).toBe("88000000.00"); // 10M + (80M - 2M)

    // 2. Member without dashboard/analytics menu gets 403
    const childBlocked = await createAndLoginMember(ownerA.accessToken, {
      name: "Blocked Child",
      email: "blocked-dash@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });
    expect(
      (
        await dashboardGet(
          authGet(
            "http://localhost/api/v1/analytics/dashboard?period=2026-05",
            childBlocked.accessToken,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await insightsGet(
          authGet(
            "http://localhost/api/v1/analytics/insights?period=2026-05",
            childBlocked.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    // 3. Category-restricted member with "dashboard" menu sees ONLY allowedCatA & sharedBankA
    const restrictedMember = await createAndLoginMember(ownerA.accessToken, {
      name: "Restricted Child",
      email: "restricted-dash@example.com",
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: [],
      isCategoryRestricted: true,
      allowedCategoryIds: [allowedCatA.id],
    });

    // Member spends 850,000 in allowedCatA (85% warning)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "850000.00",
          categoryId: allowedCatA.id,
          accountSourceId: sharedBankA.id,
          date: "2026-05-10T00:00:00.000Z",
          note: "Child Allowance Spend",
        },
        restrictedMember.accessToken,
      ),
    );

    const memberDashRes = await dashboardGet(
      authGet(
        "http://localhost/api/v1/analytics/dashboard?period=2026-05",
        restrictedMember.accessToken,
      ),
    );
    expect(memberDashRes.status).toBe(200);
    const memberDash = (await memberDashRes.json()).data;

    // Must NOT leak Owner's personalBankA (78M), secretCatA budget, or secretCatA over-budget insight
    expect(memberDash.netWorth.liquidAssets.amount).toBe("9150000.00"); // 10M - 850k
    expect(memberDash.cashFlow.totalExpenses).toBe("850000.00");
    expect(memberDash.charts.budgetVsActual.totalPlanned).toBe("1000000.00");
    expect(memberDash.charts.budgetVsActual.items).toHaveLength(1);
    expect(memberDash.charts.budgetVsActual.items[0].categoryId).toBe(
      allowedCatA.id,
    );
    expect(memberDash.recentTransactions).toHaveLength(1);
    expect(memberDash.recentTransactions[0].note).toBe("Child Allowance Spend");

    const memberInsights = (
      await (
        await insightsGet(
          authGet(
            "http://localhost/api/v1/analytics/insights?period=2026-05",
            restrictedMember.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(
      memberInsights.insights.some(
        (i: { metadata: { categoryId?: string } }) =>
          i.metadata.categoryId === secretCatA.id,
      ),
    ).toBe(false);
    expect(
      memberInsights.insights.some(
        (i: { code: string; metadata: { categoryId?: string } }) =>
          i.code === "CATEGORY_BUDGET_WARNING" &&
          i.metadata.categoryId === allowedCatA.id,
      ),
    ).toBe(true);
  });
});
