import type { TransactionEntity } from "@/modules/ledger/domain/transaction.entity";
import type { Money } from "@/shared/domain/money";

export const RECURRING_FREQUENCIES = ["WEEKLY", "MONTHLY", "YEARLY"] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export const RECURRING_TRANSACTION_TYPES = [
  "INCOME",
  "EXPENSE",
  "SAVING",
  "TRANSFER",
] as const;
export type RecurringTransactionType =
  (typeof RECURRING_TRANSACTION_TYPES)[number];

export interface RecurringRuleEntity {
  id: string;
  householdId: string;
  memberId: string;
  memberName: string;
  name: string;
  type: RecurringTransactionType;
  amount: Money;
  categoryId: string | null;
  categoryName: string | null;
  accountSourceId: string | null;
  accountSourceName: string | null;
  accountDestId: string | null;
  accountDestName: string | null;
  frequency: RecurringFrequency;
  nextRunDate: Date;
  autoPost: boolean;
  isActive: boolean;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateRecurringRuleRecordInput {
  memberId: string;
  name: string;
  type: RecurringTransactionType;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  frequency: RecurringFrequency;
  nextRunDate: Date;
  autoPost: boolean;
  isActive: boolean;
  note: string | null;
}

export interface UpdateRecurringRuleRecordInput {
  name?: string;
  type?: RecurringTransactionType;
  amount?: Money;
  categoryId?: string | null;
  accountSourceId?: string | null;
  accountDestId?: string | null;
  frequency?: RecurringFrequency;
  nextRunDate?: Date;
  autoPost?: boolean;
  isActive?: boolean;
  note?: string | null;
}

export interface ListRecurringRulesFilter {
  isActive?: boolean;
  frequency?: RecurringFrequency;
  type?: RecurringTransactionType;
  autoPost?: boolean;
  dueBefore?: Date;
  visibleMemberIds?: readonly string[];
  allowedCategoryIds?: readonly string[];
}

export type CronRecurringItemOutcome =
  | "AUTO_POSTED"
  | "REMINDER_CREATED"
  | "REMINDER_ALREADY_SENT"
  | "SKIPPED_ALREADY_PROCESSED"
  | "FAILED";

export interface CronRecurringRuleExecutionResult {
  ruleId: string;
  householdId: string;
  ruleName: string;
  autoPost: boolean;
  scheduledRunDate: Date;
  nextRunDateAfter: Date | null;
  outcome: CronRecurringItemOutcome;
  transactionId: string | null;
  notificationId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronRecurringRunSummary {
  asOf: Date;
  evaluatedCount: number;
  autoPostedCount: number;
  remindersCreatedCount: number;
  remindersSkippedCount: number;
  skippedConcurrentCount: number;
  failedCount: number;
  results: CronRecurringRuleExecutionResult[];
}

export interface ConfirmRecurringRuleResult {
  rule: RecurringRuleEntity;
  transaction: TransactionEntity;
  companionTransactions: TransactionEntity[];
  previousRunDate: Date;
  nextRunDate: Date;
}
