import type { CreatedBudgetAlertDispatch } from "./notification.entity";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import type { Money } from "@/shared/domain/money";
import type {
  CreateRecurringRuleRecordInput,
  ListRecurringRulesFilter,
  RecurringRuleEntity,
  UpdateRecurringRuleRecordInput,
} from "./recurring.entity";

export interface RecurringExecutionUnitOfWork {
  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;

  findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;

  memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean>;

  /**
   * Optimistically claims a specific due occurrence (`expectedNextRunDate`)
   * by advancing `nextRunDate` to `newNextRunDate`. Returns `true` ONLY when
   * this transaction won the claim (idempotency & concurrency guard).
   */
  claimRuleOccurrence(
    householdId: string,
    ruleId: string,
    expectedNextRunDate: Date,
    newNextRunDate: Date,
  ): Promise<boolean>;

  createTransaction(
    householdId: string,
    input: {
      memberId: string;
      date: Date;
      periodYm: string;
      type: "INCOME" | "EXPENSE" | "SAVING" | "TRANSFER";
      amount: Money;
      categoryId: string | null;
      accountSourceId: string | null;
      accountDestId: string | null;
      note: string | null;
      createdBy: string;
    },
  ): Promise<TransactionEntity>;

  applyAccountBalanceDeltas(
    householdId: string,
    deltas: readonly AccountBalanceDelta[],
  ): Promise<void>;

  ensureMonthlyBudgetForPeriod(
    householdId: string,
    periodYm: string,
  ): Promise<void>;

  evaluateBudgetThresholdAlerts?(
    householdId: string,
    periodYm: string,
    categoryId: string,
  ): Promise<CreatedBudgetAlertDispatch[]>;

  findExistingReminderNotification(
    householdId: string,
    memberId: string,
    idempotencyKey: string,
  ): Promise<{ id: string } | null>;

  createReminderNotification(
    householdId: string,
    input: {
      memberId: string;
      title: string;
      message: string;
      metadata: Record<string, unknown>;
    },
  ): Promise<{ id: string }>;

  markReminderNotificationsRead(
    householdId: string,
    idempotencyKey: string,
  ): Promise<void>;

  findRuleById(
    householdId: string,
    ruleId: string,
  ): Promise<RecurringRuleEntity | null>;
}

export interface RecurringRuleRepository {
  runInTransaction<T>(
    work: (uow: RecurringExecutionUnitOfWork) => Promise<T>,
  ): Promise<T>;

  list(
    householdId: string,
    filter?: ListRecurringRulesFilter,
  ): Promise<RecurringRuleEntity[]>;

  findById(
    householdId: string,
    ruleId: string,
  ): Promise<RecurringRuleEntity | null>;

  create(
    householdId: string,
    input: CreateRecurringRuleRecordInput,
  ): Promise<RecurringRuleEntity>;

  update(
    householdId: string,
    ruleId: string,
    input: UpdateRecurringRuleRecordInput,
  ): Promise<RecurringRuleEntity | null>;

  delete(householdId: string, ruleId: string): Promise<boolean>;

  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;

  findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;

  memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean>;

  /**
   * Cross-tenant cron query (ONLY invoked by secured `/api/v1/cron/recurring`).
   * Each returned rule carries its own `householdId` and executes strictly
   * within that household's isolated transaction.
   */
  listDueActiveRules(asOf: Date): Promise<RecurringRuleEntity[]>;
}
