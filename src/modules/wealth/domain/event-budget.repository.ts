import type { Money } from "@/shared/domain/money";
import type {
  EventBudgetEntity,
  EventBudgetStatus,
  EventExpenseEntry,
} from "./event-budget.entity";

export interface ListEventBudgetsFilter {
  status?: EventBudgetStatus;
  includeArchived?: boolean;
}

export interface CreateEventBudgetItemInput {
  itemName: string;
  plannedAmount: Money;
  note: string | null;
}

export interface UpsertEventBudgetItemInput {
  id?: string;
  itemName: string;
  plannedAmount: Money;
  note: string | null;
}

export interface CreateEventBudgetRecordInput {
  name: string;
  fundingSourceNote: string | null;
  startDate: Date | null;
  endDate: Date | null;
  items: readonly CreateEventBudgetItemInput[];
}

export interface UpdateEventBudgetRecordInput {
  name?: string;
  fundingSourceNote?: string | null;
  status?: EventBudgetStatus;
  startDate?: Date | null;
  endDate?: Date | null;
  items?: readonly UpsertEventBudgetItemInput[];
}

export interface EventBudgetRepository {
  list(
    householdId: string,
    filter?: ListEventBudgetsFilter,
  ): Promise<EventBudgetEntity[]>;
  findById(
    householdId: string,
    eventBudgetId: string,
  ): Promise<EventBudgetEntity | null>;
  listExpensesForEventBudgets(
    householdId: string,
    eventBudgetIds: readonly string[],
    visibleMemberIds?: readonly string[],
  ): Promise<EventExpenseEntry[]>;
  create(
    householdId: string,
    input: CreateEventBudgetRecordInput,
  ): Promise<EventBudgetEntity>;
  update(
    householdId: string,
    eventBudgetId: string,
    input: UpdateEventBudgetRecordInput,
  ): Promise<EventBudgetEntity | null>;
  delete(householdId: string, eventBudgetId: string): Promise<boolean>;
}
