import { describe, expect, it, vi } from "vitest";
import {
  GetMonthlyBudgetUseCase,
  PutMonthlyBudgetUseCase,
} from "@/modules/budgeting/application/monthly-budget.usecases";
import type {
  BudgetExpenseEntry,
  MonthlyBudgetEntity,
  MonthlyBudgetItemEntity,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import type { MonthlyBudgetRepository } from "@/modules/budgeting/domain/monthly-budget.repository";
import {
  aggregateMonthlyBudgetRealization,
  assertValidPeriodYm,
  buildCarryoverItems,
  evaluateBudgetStatus,
} from "@/modules/budgeting/domain/monthly-budget.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a", "spouse_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeBudgetItem(
  overrides: Partial<MonthlyBudgetItemEntity> & {
    id: string;
    categoryId: string;
    categoryName: string;
    plannedAmount: Money;
  },
): MonthlyBudgetItemEntity {
  const now = new Date();
  return {
    householdId: "hh_a",
    budgetId: "bud_1",
    parentCategoryId: "main_needs",
    categoryIsActive: true,
    isSinkingFund: false,
    note: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMockRepo(
  overrides?: Partial<MonthlyBudgetRepository>,
): MonthlyBudgetRepository {
  return {
    findByPeriod: vi.fn().mockResolvedValue(null),
    findLatestBeforePeriod: vi.fn().mockResolvedValue(null),
    ensureBudgetWithAutoCarryover: vi.fn().mockResolvedValue(null),
    replaceBudgetItems: vi.fn(),
    upsertBudgetItems: vi.fn(),
    removeBudgetItem: vi.fn(),
    findCategoriesByIds: vi.fn().mockResolvedValue([]),
    listExpensesForPeriod: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe("Monthly Budget domain rules (unit)", () => {
  it("validates YYYY-MM period strings and evaluates exact budget statuses", () => {
    expect(() => assertValidPeriodYm("2026-01")).not.toThrow();
    expect(() => assertValidPeriodYm("2026-12")).not.toThrow();
    expect(() => assertValidPeriodYm("2026-13")).toThrow(ValidationError);
    expect(() => assertValidPeriodYm("2026-00")).toThrow(ValidationError);
    expect(() => assertValidPeriodYm("26-01")).toThrow(ValidationError);

    expect(
      evaluateBudgetStatus(
        Money.fromString("1000000.00"),
        Money.fromString("850000.00"),
      ),
    ).toBe("UNDERSPENDING");
    expect(
      evaluateBudgetStatus(
        Money.fromString("1000000.00"),
        Money.fromString("1000000.00"),
      ),
    ).toBe("ON_TRACK");
    expect(
      evaluateBudgetStatus(
        Money.fromString("1000000.00"),
        Money.fromString("1000000.01"),
      ),
    ).toBe("OVERSPENDING");
  });

  it("clones only active categories in buildCarryoverItems without mutating source items", () => {
    const sourceItems: MonthlyBudgetItemEntity[] = [
      makeBudgetItem({
        id: "item_1",
        categoryId: "cat_groceries",
        categoryName: "Groceries",
        categoryIsActive: true,
        plannedAmount: Money.fromString("2000000.00"),
        note: "Weekly supermarket",
      }),
      makeBudgetItem({
        id: "item_2",
        categoryId: "cat_gym",
        categoryName: "Gym Membership",
        categoryIsActive: false, // Soft-archived
        plannedAmount: Money.fromString("500000.00"),
      }),
      makeBudgetItem({
        id: "item_3",
        categoryId: "cat_transport",
        categoryName: "Transportation",
        categoryIsActive: true,
        plannedAmount: Money.fromString("1000000.00"),
      }),
    ];

    const cloned = buildCarryoverItems(sourceItems);
    expect(cloned).toEqual([
      {
        categoryId: "cat_groceries",
        plannedAmount: Money.fromString("2000000.00"),
        note: "Weekly supermarket",
      },
      {
        categoryId: "cat_transport",
        plannedAmount: Money.fromString("1000000.00"),
        note: null,
      },
    ]);
    // Original source items untouched
    expect(sourceItems).toHaveLength(3);
  });

  it("aggregates member breakdowns, remaining balance, status, and unbudgeted expenses accurately", () => {
    const now = new Date();
    const budget: MonthlyBudgetEntity = {
      id: "bud_2026_02",
      householdId: "hh_a",
      periodYm: "2026-02",
      sourcePeriodYm: "2026-01",
      items: [
        makeBudgetItem({
          id: "item_g",
          categoryId: "cat_groceries",
          categoryName: "Groceries",
          plannedAmount: Money.fromString("2000000.00"),
        }),
        makeBudgetItem({
          id: "item_t",
          categoryId: "cat_transport",
          categoryName: "Transportation",
          plannedAmount: Money.fromString("500000.00"),
        }),
      ],
      createdAt: now,
      updatedAt: now,
    };

    const expenses: BudgetExpenseEntry[] = [
      {
        transactionId: "tx_1",
        memberId: "owner_a",
        memberName: "Mario",
        categoryId: "cat_groceries",
        categoryName: "Groceries",
        parentCategoryId: "main_needs",
        categoryIsActive: true,
        amount: Money.fromString("1200000.00"),
      },
      {
        transactionId: "tx_2",
        memberId: "spouse_a",
        memberName: "Sinta",
        categoryId: "cat_groceries",
        categoryName: "Groceries",
        parentCategoryId: "main_needs",
        categoryIsActive: true,
        amount: Money.fromString("300000.00"),
      },
      {
        transactionId: "tx_3",
        memberId: "owner_a",
        memberName: "Mario",
        categoryId: "cat_transport",
        categoryName: "Transportation",
        parentCategoryId: "main_needs",
        categoryIsActive: true,
        amount: Money.fromString("500000.00"),
      },
      {
        transactionId: "tx_4",
        memberId: "spouse_a",
        memberName: "Sinta",
        categoryId: "cat_coffee",
        categoryName: "Coffee Shops",
        parentCategoryId: "main_wants",
        categoryIsActive: true,
        amount: Money.fromString("175000.50"),
      },
      {
        transactionId: "tx_5",
        memberId: "owner_a",
        memberName: "Mario",
        categoryId: null,
        categoryName: null,
        parentCategoryId: null,
        categoryIsActive: true,
        amount: Money.fromString("25000.00"),
      },
    ];

    const summary = aggregateMonthlyBudgetRealization({
      householdId: "hh_a",
      periodYm: "2026-02",
      budget,
      expenses,
    });

    expect(summary.isAutoCarriedOver).toBe(true);
    expect(summary.sourcePeriodYm).toBe("2026-01");
    expect(summary.autoCarryoverPrompt).toContain("2026-02");

    // Groceries: Planned 2M, Actual 1.5M, Remaining 500k, UNDERSPENDING
    const groceriesLine = summary.items.find(
      (i) => i.categoryId === "cat_groceries",
    );
    expect(groceriesLine?.actualAmount.toDecimalString()).toBe("1500000.00");
    expect(groceriesLine?.remainingBalance.toDecimalString()).toBe("500000.00");
    expect(groceriesLine?.status).toBe("UNDERSPENDING");
    expect(groceriesLine?.memberBreakdown).toEqual([
      {
        memberId: "owner_a",
        memberName: "Mario",
        amount: Money.fromString("1200000.00"),
      },
      {
        memberId: "spouse_a",
        memberName: "Sinta",
        amount: Money.fromString("300000.00"),
      },
    ]);

    // Transportation: Planned 500k, Actual 500k, Remaining 0, ON_TRACK
    const transportLine = summary.items.find(
      (i) => i.categoryId === "cat_transport",
    );
    expect(transportLine?.remainingBalance.toDecimalString()).toBe("0.00");
    expect(transportLine?.status).toBe("ON_TRACK");

    // Unbudgeted expenses: Coffee Shops (175,000.50) + Uncategorized (25,000.00)
    expect(summary.unbudgetedExpenses).toHaveLength(2);
    expect(summary.unbudgetedExpenses[0]?.categoryName).toBe("Coffee Shops");
    expect(summary.unbudgetedExpenses[0]?.plannedAmount.toDecimalString()).toBe(
      "0.00",
    );
    expect(summary.unbudgetedExpenses[0]?.actualAmount.toDecimalString()).toBe(
      "175000.50",
    );
    expect(
      summary.unbudgetedExpenses[0]?.remainingBalance.toDecimalString(),
    ).toBe("-175000.50");
    expect(summary.unbudgetedExpenses[0]?.status).toBe("OVERSPENDING");

    // Totals: Planned 2.5M, Budgeted Actual 2.0M, Unbudgeted 200,000.50, Total Actual 2,200,000.50
    expect(summary.totals.totalPlanned.toDecimalString()).toBe("2500000.00");
    expect(summary.totals.totalBudgetedActual.toDecimalString()).toBe(
      "2000000.00",
    );
    expect(summary.totals.totalUnbudgetedActual.toDecimalString()).toBe(
      "200000.50",
    );
    expect(summary.totals.totalActual.toDecimalString()).toBe("2200000.50");
    expect(summary.totals.remainingBalance.toDecimalString()).toBe("299999.50");
    expect(summary.totals.status).toBe("UNDERSPENDING");
  });
});

describe("Monthly Budget Use Cases (unit)", () => {
  it("enforces menu access and rejects archived or INCOME categories on PUT", async () => {
    const repo = makeMockRepo({
      findCategoriesByIds: vi.fn().mockResolvedValue([
        { id: "cat_archived", type: "EXPENSE", isActive: false },
        { id: "cat_income", type: "INCOME", isActive: true },
      ]),
    });

    // Member without "budgets" menu is denied
    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions"],
    });
    await expect(
      new GetMonthlyBudgetUseCase(repo).execute(childCtx, "2026-01"),
    ).rejects.toThrow(ForbiddenError);

    // Rejects archived category
    await expect(
      new PutMonthlyBudgetUseCase(repo).execute(makeContext(), "2026-01", {
        items: [
          {
            categoryId: "cat_archived",
            plannedAmount: Money.fromString("100000.00"),
            note: null,
          },
        ],
      }),
    ).rejects.toThrow(ValidationError);

    // Rejects INCOME category
    await expect(
      new PutMonthlyBudgetUseCase(repo).execute(makeContext(), "2026-01", {
        items: [
          {
            categoryId: "cat_income",
            plannedAmount: Money.fromString("100000.00"),
            note: null,
          },
        ],
      }),
    ).rejects.toThrow(ValidationError);
  });
});
