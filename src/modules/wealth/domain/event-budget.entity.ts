import type { Money } from "@/shared/domain/money";

export const EVENT_BUDGET_STATUSES = [
  "ACTIVE",
  "COMPLETED",
  "ARCHIVED",
] as const;

export type EventBudgetStatus = (typeof EVENT_BUDGET_STATUSES)[number];

export const EVENT_BUDGET_REALIZATION_STATUSES = [
  "UNDERSPENDING",
  "ON_TRACK",
  "OVERSPENDING",
] as const;

export type EventBudgetRealizationStatus =
  (typeof EVENT_BUDGET_REALIZATION_STATUSES)[number];

export interface EventBudgetItemEntity {
  id: string;
  householdId: string;
  eventBudgetId: string;
  itemName: string;
  plannedAmount: Money;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EventBudgetEntity {
  id: string;
  householdId: string;
  name: string;
  fundingSourceNote: string | null;
  status: EventBudgetStatus;
  startDate: Date | null;
  endDate: Date | null;
  items: EventBudgetItemEntity[];
  createdAt: Date;
  updatedAt: Date;
}

export interface EventExpenseEntry {
  transactionId: string;
  memberId: string;
  memberName: string;
  eventBudgetId: string;
  eventBudgetItemId: string | null;
  amount: Money;
  date: Date;
  note: string | null;
}

export interface EventBudgetItemRealization {
  itemId: string;
  itemName: string;
  plannedAmount: Money;
  actualAmount: Money;
  remainingBalance: Money;
  utilizationPercent: number;
  status: EventBudgetRealizationStatus;
  note: string | null;
  transactionCount: number;
}

export interface EventBudgetRealizationSummary {
  id: string;
  householdId: string;
  name: string;
  fundingSourceNote: string | null;
  status: EventBudgetStatus;
  startDate: Date | null;
  endDate: Date | null;
  items: EventBudgetItemRealization[];
  unallocatedExpenses: {
    actualAmount: Money;
    transactionCount: number;
    transactions: {
      id: string;
      date: Date;
      amount: Money;
      memberId: string;
      memberName: string;
      note: string | null;
    }[];
  };
  totals: {
    totalPlanned: Money;
    totalAllocatedActual: Money;
    totalUnallocatedActual: Money;
    totalActual: Money;
    remainingBalance: Money;
    utilizationPercent: number;
    status: EventBudgetRealizationStatus;
    transactionCount: number;
    isIsolatedFromMonthlyBudget: true;
  };
  createdAt: Date;
  updatedAt: Date;
}
