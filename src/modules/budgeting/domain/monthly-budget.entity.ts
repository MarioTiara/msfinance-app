import type { Money } from "@/shared/domain/money";

export const BUDGET_STATUSES = [
  "UNDERSPENDING",
  "ON_TRACK",
  "OVERSPENDING",
] as const;

export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

export interface MonthlyBudgetItemEntity {
  id: string;
  householdId: string;
  budgetId: string;
  categoryId: string;
  categoryName: string;
  parentCategoryId: string | null;
  categoryIsActive: boolean;
  isSinkingFund: boolean;
  plannedAmount: Money;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MonthlyBudgetEntity {
  id: string;
  householdId: string;
  periodYm: string;
  sourcePeriodYm: string | null;
  items: MonthlyBudgetItemEntity[];
  createdAt: Date;
  updatedAt: Date;
}

export interface BudgetExpenseEntry {
  transactionId: string;
  memberId: string;
  memberName: string;
  categoryId: string | null;
  categoryName: string | null;
  parentCategoryId: string | null;
  categoryIsActive: boolean;
  amount: Money;
}

export interface MemberSpendingBreakdown {
  memberId: string;
  memberName: string;
  amount: Money;
}

export interface BudgetLineRealization {
  itemId: string | null;
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  categoryIsActive: boolean;
  isSinkingFund: boolean;
  plannedAmount: Money;
  plannedSharePercent: number;
  actualAmount: Money;
  remainingBalance: Money;
  status: BudgetStatus;
  note: string | null;
  memberBreakdown: MemberSpendingBreakdown[];
}

export interface MonthlyBudgetRealizationSummary {
  budgetId: string | null;
  householdId: string;
  periodYm: string;
  sourcePeriodYm: string | null;
  isAutoCarriedOver: boolean;
  autoCarryoverPrompt: string | null;
  items: BudgetLineRealization[];
  unbudgetedExpenses: BudgetLineRealization[];
  totals: {
    totalPlanned: Money;
    totalBudgetedActual: Money;
    totalUnbudgetedActual: Money;
    totalActual: Money;
    remainingBalance: Money;
    status: BudgetStatus;
    memberBreakdown: MemberSpendingBreakdown[];
  };
}

export const PERIOD_YM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidPeriodYm(value: string): boolean {
  return PERIOD_YM_REGEX.test(value);
}
