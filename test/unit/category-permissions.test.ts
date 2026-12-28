import { describe, expect, it } from "vitest";
import type {
  BudgetExpenseEntry,
  MonthlyBudgetEntity,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import { aggregateMonthlyBudgetRealization } from "@/modules/budgeting/domain/monthly-budget.rules";
import {
  assertCategoryAccess,
  getAllowedCategoryIds,
  isCategoryRestrictedMember,
  requireUnrestrictedBudgetWrite,
} from "@/shared/auth/authorization";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

describe("Category-level permission guards (unit)", () => {
  it("always treats OWNER as unrestricted even if isCategoryRestricted flag were true", () => {
    const ownerCtx = makeContext({
      role: "OWNER",
      isCategoryRestricted: true,
      allowedCategoryIds: ["cat_1"],
    });

    expect(isCategoryRestrictedMember(ownerCtx)).toBe(false);
    expect(getAllowedCategoryIds(ownerCtx)).toBeNull();
    expect(() => assertCategoryAccess(ownerCtx, "cat_999")).not.toThrow();
    expect(() => assertCategoryAccess(ownerCtx, null)).not.toThrow();
    expect(() => requireUnrestrictedBudgetWrite(ownerCtx)).not.toThrow();
  });

  it("treats non-owner MEMBER with isCategoryRestricted=false as unrestricted", () => {
    const spouseCtx = makeContext({
      memberId: "spouse_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
      isCategoryRestricted: false,
      allowedCategoryIds: ["cat_1"],
    });

    expect(isCategoryRestrictedMember(spouseCtx)).toBe(false);
    expect(getAllowedCategoryIds(spouseCtx)).toBeNull();
    expect(() => assertCategoryAccess(spouseCtx, "cat_any")).not.toThrow();
    expect(() => requireUnrestrictedBudgetWrite(spouseCtx)).not.toThrow();
  });

  it("enforces allowlist and read-only budget writes for restricted MEMBER", () => {
    const adikCtx = makeContext({
      memberId: "adik_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: ["adik_a"],
      isCategoryRestricted: true,
      allowedCategoryIds: ["cat_snacks", "cat_school", "cat_snacks"],
    });

    expect(isCategoryRestrictedMember(adikCtx)).toBe(true);
    expect(getAllowedCategoryIds(adikCtx)).toEqual(["cat_snacks", "cat_school"]);

    expect(() => assertCategoryAccess(adikCtx, "cat_snacks")).not.toThrow();
    expect(() => assertCategoryAccess(adikCtx, "cat_school")).not.toThrow();
    expect(() => assertCategoryAccess(adikCtx, "cat_groceries")).toThrow(
      ForbiddenError,
    );
    expect(() => assertCategoryAccess(adikCtx, null)).toThrow(ForbiddenError);
    expect(() => requireUnrestrictedBudgetWrite(adikCtx)).toThrow(
      ForbiddenError,
    );
  });

  it("recalculates plannedSharePercent and totals strictly from filtered items without leaking household totals", () => {
    const now = new Date();
    const filteredBudget: MonthlyBudgetEntity = {
      id: "bud_1",
      householdId: "hh_a",
      periodYm: "2026-04",
      sourcePeriodYm: null,
      items: [
        {
          id: "item_1",
          householdId: "hh_a",
          budgetId: "bud_1",
          categoryId: "cat_snacks",
          categoryName: "Allowance Snacks",
          parentCategoryId: "cat_main",
          categoryIsActive: true,
          isSinkingFund: false,
          plannedAmount: Money.fromString("300000.00"),
          note: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "item_2",
          householdId: "hh_a",
          budgetId: "bud_1",
          categoryId: "cat_school",
          categoryName: "School Supplies",
          parentCategoryId: "cat_main",
          categoryIsActive: true,
          isSinkingFund: false,
          plannedAmount: Money.fromString("700000.00"),
          note: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const filteredExpenses: BudgetExpenseEntry[] = [
      {
        transactionId: "tx_1",
        memberId: "adik_a",
        memberName: "Adik",
        categoryId: "cat_snacks",
        categoryName: "Allowance Snacks",
        parentCategoryId: "cat_main",
        categoryIsActive: true,
        amount: Money.fromString("120000.00"),
      },
    ];

    const summary = aggregateMonthlyBudgetRealization({
      householdId: "hh_a",
      periodYm: "2026-04",
      budget: filteredBudget,
      expenses: filteredExpenses,
    });

    expect(summary.totals.totalPlanned.toDecimalString()).toBe("1000000.00");
    expect(summary.totals.totalActual.toDecimalString()).toBe("120000.00");
    expect(summary.totals.remainingBalance.toDecimalString()).toBe("880000.00");
    expect(summary.items[0]?.plannedSharePercent).toBe(30);
    expect(summary.items[1]?.plannedSharePercent).toBe(70);
  });
});
