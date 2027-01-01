import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  AccountBalanceDelta,
  CoreTransactionType,
  TransactionEntity,
} from "./transaction.entity";

export interface ValidateCoreTransactionInput {
  type: CoreTransactionType;
  amount: Money;
  accountSourceId: string | null;
  accountDestId: string | null;
  adminFee?: Money | null;
  isReimbursable?: boolean;
  isSplit?: boolean;
}

/**
 * Pure domain validation for the 5 core transaction types:
 * INCOME, EXPENSE, SAVING, TRANSFER, ADJUSTMENT.
 */
export function validateCoreTransactionRules(
  input: ValidateCoreTransactionInput,
): void {
  const adminFee = input.adminFee ?? null;

  if (adminFee !== null && input.type !== "TRANSFER") {
    throw new ValidationError(
      "adminFee is only supported for TRANSFER transactions",
      [{ field: "adminFee", message: "Only allowed when type is TRANSFER" }],
    );
  }

  if (adminFee !== null && adminFee.isNegative()) {
    throw new ValidationError("adminFee cannot be negative", [
      { field: "adminFee", message: "Must be >= 0" },
    ]);
  }

  if (
    (input.isReimbursable || input.isSplit) &&
    input.type !== "EXPENSE"
  ) {
    throw new ValidationError(
      "isReimbursable and isSplit flags are only supported for EXPENSE transactions",
      [
        {
          field: "isReimbursable",
          message: "Only allowed when type is EXPENSE",
        },
      ],
    );
  }

  switch (input.type) {
    case "INCOME": {
      if (!input.amount.isPositive()) {
        throw new ValidationError("Income amount must be greater than 0", [
          { field: "amount", message: "Must be greater than 0" },
        ]);
      }
      if (!input.accountDestId) {
        throw new ValidationError(
          "INCOME transactions require accountDestId",
          [{ field: "accountDestId", message: "Required for INCOME" }],
        );
      }
      if (input.accountSourceId !== null) {
        throw new ValidationError(
          "INCOME transactions must not specify accountSourceId",
          [{ field: "accountSourceId", message: "Must be null for INCOME" }],
        );
      }
      return;
    }

    case "EXPENSE": {
      if (!input.amount.isPositive()) {
        throw new ValidationError("Expense amount must be greater than 0", [
          { field: "amount", message: "Must be greater than 0" },
        ]);
      }
      if (!input.accountSourceId) {
        throw new ValidationError(
          "EXPENSE transactions require accountSourceId",
          [{ field: "accountSourceId", message: "Required for EXPENSE" }],
        );
      }
      if (input.accountDestId !== null) {
        throw new ValidationError(
          "EXPENSE transactions must not specify accountDestId",
          [{ field: "accountDestId", message: "Must be null for EXPENSE" }],
        );
      }
      return;
    }

    case "SAVING": {
      if (!input.amount.isPositive()) {
        throw new ValidationError("Saving amount must be greater than 0", [
          { field: "amount", message: "Must be greater than 0" },
        ]);
      }
      if (!input.accountDestId) {
        throw new ValidationError(
          "SAVING transactions require accountDestId (target pocket/wallet)",
          [{ field: "accountDestId", message: "Required for SAVING" }],
        );
      }
      if (
        input.accountSourceId !== null &&
        input.accountSourceId === input.accountDestId
      ) {
        throw new ValidationError(
          "Source and destination accounts must be different for SAVING transfers",
          [
            {
              field: "accountDestId",
              message: "Cannot save from an account into the same account",
            },
          ],
          "SAME_ACCOUNT_TRANSFER",
        );
      }
      return;
    }

    case "TRANSFER": {
      if (!input.amount.isPositive()) {
        throw new ValidationError("Transfer amount must be greater than 0", [
          { field: "amount", message: "Must be greater than 0" },
        ]);
      }
      if (!input.accountSourceId) {
        throw new ValidationError(
          "TRANSFER transactions require accountSourceId",
          [{ field: "accountSourceId", message: "Required for TRANSFER" }],
        );
      }
      if (!input.accountDestId) {
        throw new ValidationError(
          "TRANSFER transactions require accountDestId",
          [{ field: "accountDestId", message: "Required for TRANSFER" }],
        );
      }
      if (input.accountSourceId === input.accountDestId) {
        throw new ValidationError(
          "Source and destination accounts must be different for TRANSFER",
          [
            {
              field: "accountDestId",
              message: "Cannot transfer to the same account",
            },
          ],
          "SAME_ACCOUNT_TRANSFER",
        );
      }
      return;
    }

    case "ADJUSTMENT": {
      if (input.amount.isZero()) {
        throw new ValidationError(
          "Adjustment amount cannot be zero",
          [{ field: "amount", message: "Must be non-zero" }],
          "ZERO_ADJUSTMENT",
        );
      }
      if (!input.accountDestId) {
        throw new ValidationError(
          "ADJUSTMENT transactions require accountDestId (the account being reconciled)",
          [{ field: "accountDestId", message: "Required for ADJUSTMENT" }],
        );
      }
      if (input.accountSourceId !== null) {
        throw new ValidationError(
          "ADJUSTMENT transactions must not specify accountSourceId",
          [
            {
              field: "accountSourceId",
              message: "Use accountDestId for ADJUSTMENT",
            },
          ],
        );
      }
      return;
    }
  }
}

/**
 * Computes exact account balance deltas for a single persisted transaction.
 * Invertible via `invertBalanceDeltas()` for atomic Edit/Delete rollbacks.
 */
export function computeTransactionBalanceDeltas(
  tx: Pick<
    TransactionEntity,
    "type" | "amount" | "accountSourceId" | "accountDestId"
  >,
): AccountBalanceDelta[] {
  const deltas: AccountBalanceDelta[] = [];

  switch (tx.type) {
    case "INCOME": {
      if (tx.accountDestId) {
        deltas.push({ accountId: tx.accountDestId, delta: tx.amount });
      }
      break;
    }

    case "EXPENSE": {
      if (tx.accountSourceId) {
        deltas.push({
          accountId: tx.accountSourceId,
          delta: tx.amount.negate(),
        });
      }
      break;
    }

    case "SAVING": {
      if (tx.accountSourceId) {
        deltas.push({
          accountId: tx.accountSourceId,
          delta: tx.amount.negate(),
        });
      }
      if (tx.accountDestId) {
        deltas.push({ accountId: tx.accountDestId, delta: tx.amount });
      }
      break;
    }

    case "TRANSFER": {
      if (tx.accountSourceId) {
        deltas.push({
          accountId: tx.accountSourceId,
          delta: tx.amount.negate(),
        });
      }
      if (tx.accountDestId) {
        deltas.push({ accountId: tx.accountDestId, delta: tx.amount });
      }
      break;
    }

    case "ADJUSTMENT": {
      const targetId = tx.accountDestId ?? tx.accountSourceId;
      if (targetId) {
        deltas.push({ accountId: targetId, delta: tx.amount });
      }
      break;
    }

    case "DEBT_PAYMENT": {
      if (tx.accountSourceId) {
        deltas.push({
          accountId: tx.accountSourceId,
          delta: tx.amount.negate(),
        });
      }
      break;
    }

    case "INVEST": {
      if (tx.accountSourceId) {
        deltas.push({
          accountId: tx.accountSourceId,
          delta: tx.amount.negate(),
        });
      }
      if (tx.accountDestId) {
        deltas.push({ accountId: tx.accountDestId, delta: tx.amount });
      }
      break;
    }

    default:
      break;
  }

  return mergeBalanceDeltas(deltas);
}

export function invertBalanceDeltas(
  deltas: readonly AccountBalanceDelta[],
): AccountBalanceDelta[] {
  return deltas.map((item) => ({
    accountId: item.accountId,
    delta: item.delta.negate(),
  }));
}

export function mergeBalanceDeltas(
  deltas: readonly AccountBalanceDelta[],
): AccountBalanceDelta[] {
  const byAccount = new Map<string, Money>();

  for (const item of deltas) {
    const existing = byAccount.get(item.accountId) ?? Money.zero();
    byAccount.set(item.accountId, existing.add(item.delta));
  }

  const merged: AccountBalanceDelta[] = [];
  for (const [accountId, delta] of byAccount.entries()) {
    if (!delta.isZero()) {
      merged.push({ accountId, delta });
    }
  }

  return merged;
}

export function computeAdjustmentDelta(
  currentBalance: Money,
  actualBalance: Money,
): Money {
  return actualBalance.subtract(currentBalance);
}
