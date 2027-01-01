import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type { InvestmentAction } from "./investment.entity";
import type {
  FinancialTargetDelta,
  FinancialTargetEntity,
  FinancialTargetProgressMetrics,
  TargetStatus,
} from "./financial-target.entity";

function divideHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new ValidationError("Division by zero is not allowed");
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

export interface ValidateFinancialTargetInput {
  targetAmount: Money;
  currentAmount: Money;
  monthlyAllocation: Money | null;
  requestedStatus?: TargetStatus;
}

export function resolveFinancialTargetStatus(
  targetAmount: Money,
  currentAmount: Money,
  requestedStatus?: TargetStatus,
): TargetStatus {
  if (requestedStatus === "ARCHIVED") {
    return "ARCHIVED";
  }
  return currentAmount.greaterThanOrEqual(targetAmount)
    ? "ACHIEVED"
    : "IN_PROGRESS";
}

export function validateFinancialTargetRules(
  input: ValidateFinancialTargetInput,
): { status: TargetStatus } {
  if (!input.targetAmount.isPositive()) {
    throw new ValidationError(
      "targetAmount must be greater than 0",
      [{ field: "targetAmount", message: "Must be greater than 0" }],
      "INVALID_TARGET_AMOUNT",
    );
  }

  if (input.currentAmount.isNegative()) {
    throw new ValidationError(
      "currentAmount cannot be negative",
      [{ field: "currentAmount", message: "Must be >= 0" }],
      "INVALID_CURRENT_AMOUNT",
    );
  }

  if (
    input.monthlyAllocation !== null &&
    input.monthlyAllocation.isNegative()
  ) {
    throw new ValidationError(
      "monthlyAllocation cannot be negative",
      [{ field: "monthlyAllocation", message: "Must be >= 0" }],
      "INVALID_MONTHLY_ALLOCATION",
    );
  }

  const status = resolveFinancialTargetStatus(
    input.targetAmount,
    input.currentAmount,
    input.requestedStatus,
  );

  return { status };
}

export function computeCompletionPercent(
  currentAmount: Money,
  targetAmount: Money,
): number {
  const targetMinor = targetAmount.toMinorUnits();
  if (targetMinor <= 0n) {
    return 0;
  }
  const currentMinor = currentAmount.toMinorUnits();
  if (currentMinor <= 0n) {
    return 0;
  }
  const scaled = divideHalfAwayFromZero(currentMinor * 10_000n, targetMinor);
  const percent = Number(scaled) / 100;
  return Math.min(100, percent);
}

export function computeFinancialTargetProgress(
  target: Pick<
    FinancialTargetEntity,
    "targetAmount" | "currentAmount" | "monthlyAllocation"
  >,
): FinancialTargetProgressMetrics {
  const rawRemaining = target.targetAmount.subtract(target.currentAmount);
  const remainingAmount = rawRemaining.isNegative()
    ? Money.zero()
    : rawRemaining;

  const completionPercent = computeCompletionPercent(
    target.currentAmount,
    target.targetAmount,
  );

  let estimatedMonthsToTarget: number | null = null;
  if (remainingAmount.isZero()) {
    estimatedMonthsToTarget = 0;
  } else if (
    target.monthlyAllocation !== null &&
    target.monthlyAllocation.isPositive()
  ) {
    const remMinor = remainingAmount.toMinorUnits();
    const allocMinor = target.monthlyAllocation.toMinorUnits();
    estimatedMonthsToTarget = Number(
      (remMinor + allocMinor - 1n) / allocMinor,
    );
  }

  return {
    remainingAmount,
    completionPercent,
    estimatedMonthsToTarget,
  };
}

/**
 * Computes next currentAmount & status when an auto-progress delta is applied
 * to a FinancialTarget from a saving, invest, or physical_asset mutation.
 */
export function computeFinancialTargetDeltaUpdate(
  target: Pick<
    FinancialTargetEntity,
    "targetAmount" | "currentAmount" | "status"
  >,
  delta: Money,
): { nextCurrentAmount: Money; nextStatus: TargetStatus } {
  const rawNext = target.currentAmount.add(delta);
  const nextCurrentAmount = rawNext.isNegative() ? Money.zero() : rawNext;

  const nextStatus = resolveFinancialTargetStatus(
    target.targetAmount,
    nextCurrentAmount,
    target.status === "ARCHIVED" ? "ARCHIVED" : undefined,
  );

  return { nextCurrentAmount, nextStatus };
}

/**
 * Merges multiple FinancialTarget deltas by target ID and drops zero-net entries.
 */
export function mergeFinancialTargetDeltas(
  deltas: readonly FinancialTargetDelta[],
): FinancialTargetDelta[] {
  const byTarget = new Map<string, Money>();

  for (const item of deltas) {
    const existing = byTarget.get(item.financialTargetId) ?? Money.zero();
    byTarget.set(item.financialTargetId, existing.add(item.delta));
  }

  const merged: FinancialTargetDelta[] = [];
  for (const [financialTargetId, delta] of byTarget.entries()) {
    if (!delta.isZero()) {
      merged.push({ financialTargetId, delta });
    }
  }

  return merged;
}

/**
 * Computes the auto-progress delta for an investment linked to a FinancialTarget:
 * - BUY  increments progress by +totalAmount
 * - SELL decrements progress by -totalAmount
 */
export function computeInvestmentTargetDelta(
  action: InvestmentAction,
  totalAmount: Money,
): Money {
  return action === "BUY" ? totalAmount : totalAmount.negate();
}
