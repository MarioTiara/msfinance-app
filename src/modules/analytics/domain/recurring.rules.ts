import { validateCoreTransactionRules } from "@/modules/ledger/domain/transaction.rules";
import { ValidationError } from "@/shared/domain/errors";
import type { Money } from "@/shared/domain/money";
import {
  RECURRING_FREQUENCIES,
  RECURRING_TRANSACTION_TYPES,
  type RecurringFrequency,
  type RecurringTransactionType,
} from "./recurring.entity";

function daysInUtcMonth(year: number, zeroBasedMonth: number): number {
  return new Date(Date.UTC(year, zeroBasedMonth + 1, 0)).getUTCDate();
}

/**
 * Advances a recurring rule's `nextRunDate` by exactly one frequency interval
 * in UTC, clamping end-of-month / leap-day dates cleanly (e.g., Jan 31 -> Feb 28/29,
 * Feb 29 -> Feb 28 in non-leap years).
 */
export function advanceNextRunDate(
  current: Date,
  frequency: RecurringFrequency,
): Date {
  if (Number.isNaN(current.getTime())) {
    throw new ValidationError("Invalid nextRunDate", [
      { field: "nextRunDate", message: "Must be a valid date" },
    ]);
  }

  const year = current.getUTCFullYear();
  const month = current.getUTCMonth();
  const day = current.getUTCDate();
  const hours = current.getUTCHours();
  const minutes = current.getUTCMinutes();
  const seconds = current.getUTCSeconds();
  const ms = current.getUTCMilliseconds();

  switch (frequency) {
    case "WEEKLY": {
      return new Date(
        Date.UTC(year, month, day + 7, hours, minutes, seconds, ms),
      );
    }

    case "MONTHLY": {
      const nextMonthIndex = month + 1;
      const targetYear = year + Math.floor(nextMonthIndex / 12);
      const targetMonth = nextMonthIndex % 12;
      const maxDay = daysInUtcMonth(targetYear, targetMonth);
      const clampedDay = Math.min(day, maxDay);
      return new Date(
        Date.UTC(
          targetYear,
          targetMonth,
          clampedDay,
          hours,
          minutes,
          seconds,
          ms,
        ),
      );
    }

    case "YEARLY": {
      const targetYear = year + 1;
      const maxDay = daysInUtcMonth(targetYear, month);
      const clampedDay = Math.min(day, maxDay);
      return new Date(
        Date.UTC(targetYear, month, clampedDay, hours, minutes, seconds, ms),
      );
    }
  }
}

export function isRecurringRuleDue(
  rule: { isActive: boolean; nextRunDate: Date },
  asOf: Date,
): boolean {
  return rule.isActive && rule.nextRunDate.getTime() <= asOf.getTime();
}

/**
 * Deterministic idempotency key for a specific `(ruleId, scheduledRunDate)` occurrence.
 */
export function buildRecurringOccurrenceKey(
  ruleId: string,
  scheduledRunDate: Date,
): string {
  const datePart = scheduledRunDate.toISOString().slice(0, 10);
  return `recurring:${ruleId}:${datePart}`;
}

export function isRecurringTransactionType(
  value: string,
): value is RecurringTransactionType {
  return (RECURRING_TRANSACTION_TYPES as readonly string[]).includes(value);
}

export function isRecurringFrequency(
  value: string,
): value is RecurringFrequency {
  return (RECURRING_FREQUENCIES as readonly string[]).includes(value);
}

export interface ValidateRecurringRuleInput {
  name: string;
  type: RecurringTransactionType;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  frequency: RecurringFrequency;
  nextRunDate: Date;
}

/**
 * Pure domain validation for Recurring Rules, ensuring ledger compatibility
 * for INCOME, EXPENSE, SAVING, and TRANSFER schedules.
 */
export function validateRecurringRuleInput(
  input: ValidateRecurringRuleInput,
): void {
  if (input.name.trim().length === 0) {
    throw new ValidationError("Recurring rule name is required", [
      { field: "name", message: "Name cannot be empty" },
    ]);
  }

  if (Number.isNaN(input.nextRunDate.getTime())) {
    throw new ValidationError("Invalid nextRunDate", [
      { field: "nextRunDate", message: "Must be a valid date" },
    ]);
  }

  if (!isRecurringFrequency(input.frequency)) {
    throw new ValidationError(`Unsupported frequency: ${input.frequency}`, [
      { field: "frequency", message: "Must be WEEKLY, MONTHLY, or YEARLY" },
    ]);
  }

  if (!isRecurringTransactionType(input.type)) {
    throw new ValidationError(
      `Unsupported recurring transaction type: ${input.type}`,
      [
        {
          field: "type",
          message: "Must be INCOME, EXPENSE, SAVING, or TRANSFER",
        },
      ],
    );
  }

  if (input.type === "TRANSFER" && input.categoryId !== null) {
    throw new ValidationError(
      "TRANSFER recurring rules must not specify categoryId",
      [{ field: "categoryId", message: "Must be null for TRANSFER" }],
    );
  }

  // Reuse Ledger's exact core transaction validation rules
  validateCoreTransactionRules({
    type: input.type,
    amount: input.amount,
    accountSourceId: input.accountSourceId,
    accountDestId: input.accountDestId,
  });
}

export function buildRecurringTransactionNote(
  ruleName: string,
  ruleNote: string | null,
): string {
  const prefix = `[Recurring] ${ruleName.trim()}`;
  if (ruleNote && ruleNote.trim().length > 0) {
    return `${prefix}: ${ruleNote.trim()}`;
  }
  return prefix;
}
