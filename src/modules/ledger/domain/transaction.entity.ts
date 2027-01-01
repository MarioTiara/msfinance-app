import type { Money } from "@/shared/domain/money";

export const CORE_TRANSACTION_TYPES = [
  "INCOME",
  "EXPENSE",
  "SAVING",
  "TRANSFER",
  "ADJUSTMENT",
] as const;

export type CoreTransactionType = (typeof CORE_TRANSACTION_TYPES)[number];

export const RECORDABLE_TRANSACTION_TYPES = [
  "INCOME",
  "EXPENSE",
  "SAVING",
  "TRANSFER",
  "ADJUSTMENT",
  "DEBT_PAYMENT",
] as const;

export type RecordableTransactionType =
  (typeof RECORDABLE_TRANSACTION_TYPES)[number];

export const ALL_TRANSACTION_TYPES = [
  "INCOME",
  "EXPENSE",
  "SAVING",
  "TRANSFER",
  "ADJUSTMENT",
  "INVEST",
  "DEBT_PAYMENT",
] as const;

export type TransactionType = (typeof ALL_TRANSACTION_TYPES)[number];

export interface TransactionEntity {
  id: string;
  householdId: string;
  memberId: string;
  date: Date;
  periodYm: string;
  type: TransactionType;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId: string | null;
  eventBudgetId: string | null;
  eventBudgetItemId: string | null;
  loanInstallmentId: string | null;
  isReimbursable: boolean;
  isSplit: boolean;
  note: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountBalanceDelta {
  accountId: string;
  delta: Money;
}

export function formatPeriodYm(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function isCoreTransactionType(
  type: TransactionType,
): type is CoreTransactionType {
  return (CORE_TRANSACTION_TYPES as readonly string[]).includes(type);
}
