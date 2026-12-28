import type { Money } from "@/shared/domain/money";
import type {
  BudgetExpenseEntry,
  MonthlyBudgetEntity,
} from "./monthly-budget.entity";
import type { CarryoverItemPlan } from "./monthly-budget.rules";

export interface UpsertBudgetItemInput {
  categoryId: string;
  plannedAmount: Money;
  note: string | null;
}

export interface BudgetCategoryValidationRecord {
  id: string;
  type: "INCOME" | "EXPENSE";
  isActive: boolean;
}

export interface MonthlyBudgetRepository {
  findByPeriod(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null>;
  findLatestBeforePeriod(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null>;
  ensureBudgetWithAutoCarryover(
    householdId: string,
    periodYm: string,
  ): Promise<MonthlyBudgetEntity | null>;
  replaceBudgetItems(
    householdId: string,
    periodYm: string,
    items: readonly UpsertBudgetItemInput[],
  ): Promise<MonthlyBudgetEntity>;
  upsertBudgetItems(
    householdId: string,
    periodYm: string,
    items: readonly UpsertBudgetItemInput[],
    carryoverItemsIfNew?: {
      sourcePeriodYm: string | null;
      items: readonly CarryoverItemPlan[];
    },
  ): Promise<MonthlyBudgetEntity>;
  removeBudgetItem(
    householdId: string,
    periodYm: string,
    categoryId: string,
  ): Promise<MonthlyBudgetEntity | null>;
  findCategoriesByIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<BudgetCategoryValidationRecord[]>;
  listExpensesForPeriod(
    householdId: string,
    periodYm: string,
    visibleMemberIds?: readonly string[],
    allowedCategoryIds?: readonly string[],
  ): Promise<BudgetExpenseEntry[]>;
}
