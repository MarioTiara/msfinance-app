import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  EventBudgetEntity,
  EventBudgetItemRealization,
  EventBudgetRealizationStatus,
  EventBudgetRealizationSummary,
  EventExpenseEntry,
} from "./event-budget.entity";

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

export function evaluateEventBudgetStatus(
  plannedAmount: Money,
  actualAmount: Money,
): EventBudgetRealizationStatus {
  if (actualAmount.greaterThan(plannedAmount)) {
    return "OVERSPENDING";
  }
  if (actualAmount.equals(plannedAmount)) {
    return "ON_TRACK";
  }
  return "UNDERSPENDING";
}

export function computeUtilizationPercent(
  actualAmount: Money,
  plannedAmount: Money,
): number {
  const plannedMinor = plannedAmount.toMinorUnits();
  if (plannedMinor <= 0n) {
    return actualAmount.isPositive() ? 100 : 0;
  }
  const actualMinor = actualAmount.toMinorUnits();
  if (actualMinor <= 0n) {
    return 0;
  }
  const scaled = divideHalfAwayFromZero(actualMinor * 10_000n, plannedMinor);
  return Number(scaled) / 100;
}

export interface EventBudgetItemRuleInput {
  itemName: string;
  plannedAmount: Money;
}

export interface ValidateEventBudgetInput {
  startDate: Date | null;
  endDate: Date | null;
  items?: readonly EventBudgetItemRuleInput[];
}

export function validateEventBudgetRules(input: ValidateEventBudgetInput): void {
  if (
    input.startDate !== null &&
    input.endDate !== null &&
    input.endDate.getTime() < input.startDate.getTime()
  ) {
    throw new ValidationError(
      "endDate cannot be earlier than startDate",
      [{ field: "endDate", message: "Must be on or after startDate" }],
      "INVALID_DATE_RANGE",
    );
  }

  if (input.items !== undefined) {
    const seenNames = new Set<string>();
    for (const item of input.items) {
      const normalizedName = item.itemName.trim().toLowerCase();
      if (normalizedName.length === 0) {
        throw new ValidationError(
          "Event budget itemName cannot be empty",
          [{ field: "items", message: "itemName is required" }],
        );
      }
      if (seenNames.has(normalizedName)) {
        throw new ValidationError(
          `Duplicate event budget item "${item.itemName.trim()}"`,
          [{ field: "items", message: "Duplicate itemName is not allowed" }],
          "DUPLICATE_EVENT_BUDGET_ITEM",
        );
      }
      seenNames.add(normalizedName);

      if (item.plannedAmount.isNegative()) {
        throw new ValidationError(
          `plannedAmount for "${item.itemName.trim()}" cannot be negative`,
          [{ field: "items", message: "plannedAmount must be >= 0" }],
          "INVALID_PLANNED_AMOUNT",
        );
      }
    }
  }
}

/**
 * Pure domain isolation helper: filters out Event/Project RAB transactions
 * so regular monthly expense averages and monthly budgets are never distorted.
 */
export function filterRegularMonthlyExpenses<
  T extends { eventBudgetId: string | null },
>(expenses: readonly T[]): T[] {
  return expenses.filter((entry) => entry.eventBudgetId === null);
}

/**
 * Aggregates Planned vs. Actual line items and unallocated expenses for a single
 * Event / Project Budget (RAB) using exact Money arithmetic.
 */
export function aggregateEventBudgetRealization(
  budget: EventBudgetEntity,
  expenses: readonly EventExpenseEntry[],
): EventBudgetRealizationSummary {
  const byItemId = new Map<string, { actual: Money; count: number }>();
  const unallocatedList: EventBudgetRealizationSummary["unallocatedExpenses"]["transactions"] =
    [];
  let totalUnallocatedActual = Money.zero();

  const knownItemIds = new Set(budget.items.map((item) => item.id));

  for (const exp of expenses) {
    if (exp.eventBudgetId !== budget.id) {
      continue;
    }

    if (exp.eventBudgetItemId !== null && knownItemIds.has(exp.eventBudgetItemId)) {
      const current = byItemId.get(exp.eventBudgetItemId) ?? {
        actual: Money.zero(),
        count: 0,
      };
      byItemId.set(exp.eventBudgetItemId, {
        actual: current.actual.add(exp.amount),
        count: current.count + 1,
      });
    } else {
      totalUnallocatedActual = totalUnallocatedActual.add(exp.amount);
      unallocatedList.push({
        id: exp.transactionId,
        date: exp.date,
        amount: exp.amount,
        memberId: exp.memberId,
        memberName: exp.memberName,
        note: exp.note,
      });
    }
  }

  let totalPlanned = Money.zero();
  let totalAllocatedActual = Money.zero();
  let totalAllocatedCount = 0;

  const itemRealizations: EventBudgetItemRealization[] = budget.items.map(
    (item) => {
      const agg = byItemId.get(item.id) ?? { actual: Money.zero(), count: 0 };
      totalPlanned = totalPlanned.add(item.plannedAmount);
      totalAllocatedActual = totalAllocatedActual.add(agg.actual);
      totalAllocatedCount += agg.count;

      return {
        itemId: item.id,
        itemName: item.itemName,
        plannedAmount: item.plannedAmount,
        actualAmount: agg.actual,
        remainingBalance: item.plannedAmount.subtract(agg.actual),
        utilizationPercent: computeUtilizationPercent(
          agg.actual,
          item.plannedAmount,
        ),
        status: evaluateEventBudgetStatus(item.plannedAmount, agg.actual),
        note: item.note,
        transactionCount: agg.count,
      };
    },
  );

  const totalActual = totalAllocatedActual.add(totalUnallocatedActual);
  const remainingBalance = totalPlanned.subtract(totalActual);
  const totalTxCount = totalAllocatedCount + unallocatedList.length;

  return {
    id: budget.id,
    householdId: budget.householdId,
    name: budget.name,
    fundingSourceNote: budget.fundingSourceNote,
    status: budget.status,
    startDate: budget.startDate,
    endDate: budget.endDate,
    items: itemRealizations,
    unallocatedExpenses: {
      actualAmount: totalUnallocatedActual,
      transactionCount: unallocatedList.length,
      transactions: unallocatedList,
    },
    totals: {
      totalPlanned,
      totalAllocatedActual,
      totalUnallocatedActual,
      totalActual,
      remainingBalance,
      utilizationPercent: computeUtilizationPercent(totalActual, totalPlanned),
      status: evaluateEventBudgetStatus(totalPlanned, totalActual),
      transactionCount: totalTxCount,
      isIsolatedFromMonthlyBudget: true,
    },
    createdAt: budget.createdAt,
    updatedAt: budget.updatedAt,
  };
}
