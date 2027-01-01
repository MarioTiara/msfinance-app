import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { GET as ratiosGet } from "@/app/api/v1/analytics/ratios/route";
import { PUT as marketValuesUpsertPut } from "@/app/api/v1/asset-market-values/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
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

describe("GET /api/v1/analytics/ratios (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("computes all 7 financial health ratios end-to-end with MoM deltas and excludes neutral/RAB flows", async () => {
    const owner = await registerOwner(
      "Keluarga Mario & Sintia",
      "ratios-owner@example.com",
    );

    // Accounts:
    // Main Bank: 40,000,000
    // Emergency Pocket (isEmergencyFund: true): 54,000,000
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
              balance: "40000000.00",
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
              name: "Dana Darurat",
              type: "POCKET",
              isShared: true,
              isEmergencyFund: true,
              balance: "54000000.00",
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
            {
              name: "Salary",
              type: "INCOME",
              incomeClass: "ACTIVE",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const foodCat = (
      await (
        await categoriesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/categories",
            "POST",
            {
              name: "Groceries",
              type: "EXPENSE",
            },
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
            {
              name: "Transportation",
              type: "EXPENSE",
            },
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
          assetType: "VEHICLE",
          name: "Family Motorcycle",
          acquisitionValue: "55000000.00",
          currentValue: "50000000.00",
        },
        owner.accessToken,
      ),
    );

    // Event Budget (RAB) whose expense must NOT distort regular monthly ratios
    const rab = (
      await (
        await eventBudgetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/event-budgets",
            "POST",
            {
              name: "Lebaran 2026",
              items: [{ itemName: "Mudik", plannedAmount: "6000000.00" }],
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Fixed loan: 12M principal, 12M totalPayable, 4 months => 3,000,000 per installment
    const loan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Home Appliance Loan",
              type: "BANK_LOAN",
              paymentScheme: "FIXED",
              principalAmount: "12000000.00",
              totalPayable: "12000000.00",
              tenorMonth: 4,
              startDate: "2026-03-01T00:00:00.000Z",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // --- PREVIOUS PERIOD: 2026-03 ---
    // Income 20M, Expense 12M (60%), Saving 3M (15%), Debt Payment 3M (15%)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "20000000.00",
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
          amount: "12000000.00",
          categoryId: foodCat.id,
          accountSourceId: mainBank.id,
          date: "2026-03-10T00:00:00.000Z",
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
          amount: "3000000.00",
          accountSourceId: mainBank.id,
          accountDestId: emergencyPocket.id,
          date: "2026-03-15T00:00:00.000Z",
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
          date: "2026-03-20T00:00:00.000Z",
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

    // --- CURRENT PERIOD: 2026-04 ---
    // Income: 20,000,000
    // Regular Expenses: 7,000,000 (Groceries) + 3,000,000 (Transport) = 10,000,000 => 50% (HEALTHY)
    // RAB Event Expense: 5,000,000 => isolated from monthly expense ratio
    // Saving (internal to emergencyPocket): 3,000,000 => Emergency Pocket balance = 54M + 3M + 3M = 60,000,000
    // Investment BUY: 2 lots BBCA @ 10,000 + 0 fee = 2,000,000 => Total Savings + Invest BUY = 5,000,000 => 25% (HEALTHY)
    // Market value BBCA = 15,000 => Live Investment Value = 3,000,000
    // Debt Payment (2nd installment): 3,000,000 => DSR = 15% (HEALTHY)
    // Transfer (neutral, 0 fee): 2,000,000 mainBank -> emergencyPocket (wait: use separate bank so emergencyPocket stays 60M!)
    // Adjustment (neutral): +0 -> test on mainBank (+1,000,000)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "20000000.00",
          categoryId: salaryCat.id,
          accountDestId: mainBank.id,
          date: "2026-04-01T00:00:00.000Z",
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
          amount: "7000000.00",
          categoryId: foodCat.id,
          accountSourceId: mainBank.id,
          date: "2026-04-05T00:00:00.000Z",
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
          amount: "3000000.00",
          categoryId: transportCat.id,
          accountSourceId: mainBank.id,
          date: "2026-04-08T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    // RAB expense (isolated!)
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "5000000.00",
          categoryId: transportCat.id,
          accountSourceId: mainBank.id,
          eventBudgetId: rab.id,
          date: "2026-04-09T00:00:00.000Z",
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
          amount: "3000000.00",
          accountSourceId: mainBank.id,
          accountDestId: emergencyPocket.id,
          date: "2026-04-12T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "BUY",
          units: 2,
          unitPrice: "10000.00",
          fee: "0.00",
          accountSourceId: mainBank.id,
          date: "2026-04-14T00:00:00.000Z",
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
          currentPrice: "15000.00",
        },
        owner.accessToken,
      ),
    );
    await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${loan.id}/installments/${loan.installments[1].id}/pay`,
        "POST",
        {
          accountSourceId: mainBank.id,
          date: "2026-04-20T00:00:00.000Z",
        },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: loan.id,
          installmentId: loan.installments[1].id,
        }),
      },
    );

    const res = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-04",
        owner.accessToken,
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const data = body.data;
    expect(data.householdName).toBe("Keluarga Mario & Sintia");
    expect(data.periodYm).toBe("2026-04");
    expect(data.previousPeriodYm).toBe("2026-03");

    // Verify exact raw totals (RAB 5M excluded from totalExpenses!)
    expect(data.summary.totalIncome).toBe("20000000.00");
    expect(data.summary.totalExpenses).toBe("10000000.00");
    expect(data.summary.totalSavings).toBe("3000000.00");
    expect(data.summary.totalInvestmentsBuy).toBe("2000000.00");
    expect(data.summary.totalSavingsAndInvestments).toBe("5000000.00");
    expect(data.summary.totalDebtPayments).toBe("3000000.00");
    expect(data.summary.netCashFlow).toBe("10000000.00");
    expect(data.summary.totalEmergencyFund).toBe("60000000.00");
    expect(data.summary.totalInvestmentValue).toBe("3000000.00");
    expect(data.summary.totalPhysicalAssets).toBe("50000000.00");

    // Verify all 7 ratios
    expect(data.ratios).toHaveLength(7);
    expect(data.byKey.savings_ratio.value).toBe(25);
    expect(data.byKey.savings_ratio.status).toBe("HEALTHY");
    expect(data.byKey.savings_ratio.delta).toBe(10); // 25% - 15%
    expect(data.byKey.savings_ratio.isDeltaFavorable).toBe(true);

    expect(data.byKey.debt_service_ratio.value).toBe(15);
    expect(data.byKey.debt_service_ratio.status).toBe("HEALTHY");
    expect(data.byKey.debt_service_ratio.delta).toBe(0);

    expect(data.byKey.expense_ratio.value).toBe(50);
    expect(data.byKey.expense_ratio.status).toBe("HEALTHY");
    expect(data.byKey.expense_ratio.delta).toBe(-10); // 50% - 60%
    expect(data.byKey.expense_ratio.isDeltaFavorable).toBe(true);
    expect(data.byKey.expense_ratio.components.topExpenseCategories[0]).toEqual({
      categoryId: foodCat.id,
      categoryName: "Groceries",
      amount: "7000000.00",
      sharePercent: 70,
    });

    // Emergency Fund: 60M / (6 * 10M) = 1.0x -> HEALTHY (6.0 months covered)
    expect(data.byKey.emergency_fund_ratio.value).toBe(1);
    expect(data.byKey.emergency_fund_ratio.components.monthsCovered).toBe(6);
    expect(data.byKey.emergency_fund_ratio.status).toBe("HEALTHY");

    // Investment Ratio: 3M / Total Assets (mainBank + 60M + 3M + 50M) < 10% -> CRITICAL
    expect(data.byKey.investment_ratio.status).toBe("CRITICAL");

    // Cash Flow: +10,000,000 (prev +8,000,000 -> +25% favorable)
    expect(data.byKey.cash_flow_ratio.amount).toBe("10000000.00");
    expect(data.byKey.cash_flow_ratio.deltaAmount).toBe("2000000.00");
    expect(data.byKey.cash_flow_ratio.deltaPercent).toBe(25);
    expect(data.byKey.cash_flow_ratio.status).toBe("HEALTHY");

    // Liquidity Ratio: Derived Liquid Assets / 10M >= 6x -> HEALTHY
    expect(data.byKey.liquidity_ratio.status).toBe("HEALTHY");
    expect(data.byKey.liquidity_ratio.value).toBeGreaterThanOrEqual(6);

    // Urgency sort: CRITICAL first
    expect(data.ratios[0].key).toBe("investment_ratio");
    expect(data.ratios[0].status).toBe("CRITICAL");
    expect(data.healthScore).not.toBeNull();
    expect(data.previousHealthScore).not.toBeNull();
    expect(data.healthScoreDelta).toBeGreaterThan(0);

    // Custom emergencyFundMonths=3 query param works
    const customRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-04&emergencyFundMonths=3",
        owner.accessToken,
      ),
    );
    expect(customRes.status).toBe(200);
    const customData = (await customRes.json()).data;
    expect(customData.byKey.emergency_fund_ratio.value).toBe(2); // 60M / (3 * 10M)
    expect(customData.byKey.emergency_fund_ratio.components.targetMonths).toBe(3);

    // Invalid period query returns 400
    const badRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-99",
        owner.accessToken,
      ),
    );
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("handles empty periods and zero-income periods gracefully via HTTP API", async () => {
    const owner = await registerOwner("Empty Home", "empty-ratios@example.com");

    // Empty month -> NO_DATA
    const emptyRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-05",
        owner.accessToken,
      ),
    );
    expect(emptyRes.status).toBe(200);
    const emptyData = (await emptyRes.json()).data;
    expect(emptyData.overallStatus).toBe("NO_DATA");
    expect(emptyData.healthScore).toBeNull();
    expect(emptyData.statusCounts.noData).toBe(7);

    // Add bank account and expense with zero income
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

    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "2000000.00",
          accountSourceId: bank.id,
          date: "2026-05-10T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    const zeroIncRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-05",
        owner.accessToken,
      ),
    );
    expect(zeroIncRes.status).toBe(200);
    const zeroIncData = (await zeroIncRes.json()).data;
    expect(zeroIncData.byKey.expense_ratio.value).toBeNull();
    expect(zeroIncData.byKey.expense_ratio.status).toBe("CRITICAL");
    expect(zeroIncData.byKey.expense_ratio.edgeCase).toBe(
      "ZERO_INCOME_WITH_OUTFLOW",
    );
    expect(zeroIncData.byKey.cash_flow_ratio.amount).toBe("-2000000.00");
    expect(zeroIncData.byKey.cash_flow_ratio.status).toBe("CRITICAL");
    expect(zeroIncData.byKey.liquidity_ratio.value).toBe(4); // 8M / 2M = 4x (WARNING)
    expect(zeroIncData.byKey.liquidity_ratio.status).toBe("WARNING");
  });

  it("enforces authentication, multi-tenant household isolation, menu RBAC, and granular member/category visibility", async () => {
    // 1. Unauthenticated -> 401
    const unauthRes = await ratiosGet(
      authGet("http://localhost/api/v1/analytics/ratios?period=2026-06"),
    );
    expect(unauthRes.status).toBe(401);

    const ownerA = await registerOwner("Household A", "a-ratios@example.com");
    const ownerB = await registerOwner("Household B", "b-ratios@example.com");

    // Household A: shared bank (10M), owner personal bank (50M)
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
              balance: "50000000.00",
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
            { name: "Allowance Expense", type: "EXPENSE" },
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
            { name: "Private Expense", type: "EXPENSE" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    // Owner A records income 10M + expenses
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "INCOME",
          amount: "10000000.00",
          accountDestId: personalBankA.id,
          date: "2026-06-01T00:00:00.000Z",
        },
        ownerA.accessToken,
      ),
    );
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "4000000.00",
          categoryId: secretCatA.id,
          accountSourceId: personalBankA.id,
          date: "2026-06-05T00:00:00.000Z",
        },
        ownerA.accessToken,
      ),
    );

    // Household B: massive income/assets (must NEVER leak into Household A)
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
              balance: "999000000.00",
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
          amount: "500000000.00",
          accountDestId: bankB.id,
          date: "2026-06-01T00:00:00.000Z",
        },
        ownerB.accessToken,
      ),
    );

    // Verify Household A sees ONLY Household A's numbers
    const ownerARes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-06",
        ownerA.accessToken,
      ),
    );
    expect(ownerARes.status).toBe(200);
    const ownerAData = (await ownerARes.json()).data;
    expect(ownerAData.householdId).toBe(ownerA.householdId);
    expect(ownerAData.summary.totalIncome).toBe("10000000.00");
    expect(ownerAData.summary.totalExpenses).toBe("4000000.00");
    // Shared (10M) + Personal (50M + 10M - 4M = 56M) = 66M
    expect(ownerAData.summary.totalCashAndBank).toBe("66000000.00");

    // 2. Member without "analytics" menu -> 403
    const childNoAnalytics = await createAndLoginMember(ownerA.accessToken, {
      name: "Child No Analytics",
      email: "child-no-analytics@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });
    const forbiddenRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-06",
        childNoAnalytics.accessToken,
      ),
    );
    expect(forbiddenRes.status).toBe(403);

    // 3. Member with "analytics" menu, restricted to own visibility + allowedCatA
    const memberRestricted = await createAndLoginMember(ownerA.accessToken, {
      name: "Restricted Member",
      email: "member-analytics@example.com",
      allowedMenus: ["analytics", "transactions"],
      visibleMemberIds: [],
      isCategoryRestricted: true,
      allowedCategoryIds: [allowedCatA.id],
    });

    // Member logs 1M expense in allowedCatA on sharedBankA
    await transactionsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "EXPENSE",
          amount: "1000000.00",
          categoryId: allowedCatA.id,
          accountSourceId: sharedBankA.id,
          date: "2026-06-10T00:00:00.000Z",
        },
        memberRestricted.accessToken,
      ),
    );

    const memberRes = await ratiosGet(
      authGet(
        "http://localhost/api/v1/analytics/ratios?period=2026-06",
        memberRestricted.accessToken,
      ),
    );
    expect(memberRes.status).toBe(200);
    const memberData = (await memberRes.json()).data;
    // Sees ONLY their own allowed-category expense (1M) & shared bank (9M), NOT Owner's 10M income, 4M secret expense, or 56M personal bank
    expect(memberData.summary.totalIncome).toBe("0.00");
    expect(memberData.summary.totalExpenses).toBe("1000000.00");
    expect(memberData.summary.totalCashAndBank).toBe("9000000.00");
  });
});
