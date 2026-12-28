import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import {
  isValidPeriodYm,
  type BudgetExpenseEntry,
  type BudgetLineRealization,
  type BudgetStatus,
  type MemberSpendingBreakdown,
  type MonthlyBudgetEntity,
  type MonthlyBudgetItemEntity,
  type MonthlyBudgetRealizationSummary,
} from "./monthly-budget.entity";

export interface CarryoverItemPlan {
  categoryId: string;
  plannedAmount: Money;
  note: string | null;
}

export function assertValidPeriodYm(periodYm: string): void {
  if (!isValidPeriodYm(periodYm)) {
    throw new ValidationError(
      `Invalid periodYm "${periodYm}". Expected format YYYY-MM`,
      [{ field: "periodYm", message: "Must match YYYY-MM format" }],
      "INVALID_PERIOD_YM",
    );
  }
}

export function evaluateBudgetStatus(
  plannedAmount: Money,
  actualAmount: Money,
): BudgetStatus {
  if (actualAmount.greaterThan(plannedAmount)) {
    return "OVERSPENDING";
  }
  if (actualAmount.equals(plannedAmount)) {
    return "ON_TRACK";
  }
  return "UNDERSPENDING";
}

/**
 * Pure Auto-Carryover cloning rule:
 * Clones ONLY items whose category is currently active (`categoryIsActive === true`),
 * excluding soft-archived categories without modifying the source month.
 */
export function buildCarryoverItems(
  sourceItems: readonly MonthlyBudgetItemEntity[],
): CarryoverItemPlan[] {
  return sourceItems
    .filter((item) => item.categoryIsActive)
    .map((item) => ({
      categoryId: item.categoryId,
      plannedAmount: item.plannedAmount,
      note: item.note,
    }));
}

function buildMemberBreakdown(
  entries: readonly BudgetExpenseEntry[],
): MemberSpendingBreakdown[] {
  const byMember = new Map<
    string,
    { memberId: string; memberName: string; amount: Money }
  >();

  for (const entry of entries) {
    const current = byMember.get(entry.memberId);
    if (current) {
      current.amount = current.amount.add(entry.amount);
    } else {
      byMember.set(entry.memberId, {
        memberId: entry.memberId,
        memberName: entry.memberName,
        amount: entry.amount,
      });
    }
  }

  return Array.from(byMember.values()).sort((a, b) => {
    if (b.amount.greaterThan(a.amount)) return 1;
    if (a.amount.greaterThan(b.amount)) return -1;
    return a.memberName.localeCompare(b.memberName);
  });
}

function computeSharePercent(part: Money, total: Money): number {
  const totalMinor = total.toMinorUnits();
  if (totalMinor <= 0n) {
    return 0;
  }
  const partMinor = part.toMinorUnits();
  // Basis points (0.01% precision) using half-away-from-zero integer math
  const scaled = partMinor * 10000n;
  const quotient = scaled / totalMinor;
  const remainder = scaled % totalMinor;
  const bps = remainder * 2n >= totalMinor ? quotient + 1n : quotient;
  return Number(bps) / 100;
}

/**
 * Pure Monthly Budget Realization Aggregator:
 * Computes per-category member breakdowns, Total Actuals, Remaining Balance (Plan - Actual),
 * status (UNDERSPENDING / ON_TRACK / OVERSPENDING), and surfaces Unbudgeted Expenses.
 */
export function aggregateMonthlyBudgetRealization(params: {
  householdId: string;
  periodYm: string;
  budget: MonthlyBudgetEntity | null;
  expenses: readonly BudgetExpenseEntry[];
}): MonthlyBudgetRealizationSummary {
  const { householdId, periodYm, budget, expenses } = params;

  const expensesByCategory = new Map<string, BudgetExpenseEntry[]>();
  const UNCATEGORIZED_KEY = "__UNCATEGORIZED__";

  for (const expense of expenses) {
    const key = expense.categoryId ?? UNCATEGORIZED_KEY;
    const bucket = expensesByCategory.get(key);
    if (bucket) {
      bucket.push(expense);
    } else {
      expensesByCategory.set(key, [expense]);
    }
  }

  const budgetedCategoryIds = new Set<string>();
  const budgetedLines: BudgetLineRealization[] = [];
  const totalPlanned = Money.sum(
    (budget?.items ?? []).map((item) => item.plannedAmount),
  );

  for (const item of budget?.items ?? []) {
    budgetedCategoryIds.add(item.categoryId);
    const matchedExpenses = expensesByCategory.get(item.categoryId) ?? [];
    const actualAmount = Money.sum(matchedExpenses.map((e) => e.amount));
    const remainingBalance = item.plannedAmount.subtract(actualAmount);

    budgetedLines.push({
      itemId: item.id,
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      parentCategoryId: item.parentCategoryId,
      categoryIsActive: item.categoryIsActive,
      isSinkingFund: item.isSinkingFund,
      plannedAmount: item.plannedAmount,
      plannedSharePercent: computeSharePercent(item.plannedAmount, totalPlanned),
      actualAmount,
      remainingBalance,
      status: evaluateBudgetStatus(item.plannedAmount, actualAmount),
      note: item.note,
      memberBreakdown: buildMemberBreakdown(matchedExpenses),
    });
  }

  const unbudgetedExpenses: BudgetLineRealization[] = [];
  for (const [key, group] of expensesByCategory.entries()) {
    if (key !== UNCATEGORIZED_KEY && budgetedCategoryIds.has(key)) {
      continue;
    }

    const first = group[0];
    if (!first) continue;

    const plannedAmount = Money.zero();
    const actualAmount = Money.sum(group.map((e) => e.amount));
    const remainingBalance = plannedAmount.subtract(actualAmount);

    unbudgetedExpenses.push({
      itemId: null,
      categoryId: first.categoryId,
      categoryName: first.categoryName ?? "Uncategorized",
      parentCategoryId: first.parentCategoryId,
      categoryIsActive: first.categoryIsActive,
      isSinkingFund: false,
      plannedAmount,
      plannedSharePercent: 0,
      actualAmount,
      remainingBalance,
      status: evaluateBudgetStatus(plannedAmount, actualAmount),
      note: null,
      memberBreakdown: buildMemberBreakdown(group),
    });
  }

  unbudgetedExpenses.sort((a, b) => {
    if (b.actualAmount.greaterThan(a.actualAmount)) return 1;
    if (a.actualAmount.greaterThan(b.actualAmount)) return -1;
    return a.categoryName.localeCompare(b.categoryName);
  });

  const totalBudgetedActual = Money.sum(
    budgetedLines.map((line) => line.actualAmount),
  );
  const totalUnbudgetedActual = Money.sum(
    unbudgetedExpenses.map((line) => line.actualAmount),
  );
  const totalActual = totalBudgetedActual.add(totalUnbudgetedActual);
  const remainingBalance = totalPlanned.subtract(totalActual);

  const sourcePeriodYm = budget?.sourcePeriodYm ?? null;
  const isAutoCarriedOver = sourcePeriodYm !== null;

  return {
    budgetId: budget?.id ?? null,
    householdId,
    periodYm,
    sourcePeriodYm,
    isAutoCarriedOver,
    autoCarryoverPrompt: isAutoCarriedOver
      ? `Budget for ${periodYm} is active based on ${sourcePeriodYm} — want to adjust?`
      : null,
    items: budgetedLines,
    unbudgetedExpenses,
    totals: {
      totalPlanned,
      totalBudgetedActual,
      totalUnbudgetedActual,
      totalActual,
      remainingBalance,
      status: evaluateBudgetStatus(totalPlanned, totalActual),
      memberBreakdown: buildMemberBreakdown(expenses),
    },
  };
}
