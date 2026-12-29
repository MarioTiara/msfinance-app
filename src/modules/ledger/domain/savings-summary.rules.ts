import { Money } from "@/shared/domain/money";
import type {
  MonthlyCashflowPoint,
  PocketEntryDirection,
  PocketLedgerEntry,
  PocketRawTransaction,
  PocketSummary,
  SavingsPocketAccount,
  SavingsSummary,
  SinkingFundRawData,
  SinkingFundSummary,
} from "./savings-summary.entity";

interface ClassifiedPocketMovement {
  direction: PocketEntryDirection;
  amount: Money; // Always positive magnitude
  signedDelta: Money; // +amount for DEBIT, -amount for CREDIT
}

/**
 * Classifies how a transaction affects a specific pocket account.
 * DEBIT = inflow into pocket (+), CREDIT = withdrawal out of pocket (-).
 */
export function classifyPocketMovement(
  pocketId: string,
  tx: Pick<
    PocketRawTransaction,
    "type" | "amount" | "accountSourceId" | "accountDestId"
  >,
): ClassifiedPocketMovement | null {
  if (tx.type === "ADJUSTMENT") {
    const targetId = tx.accountDestId ?? tx.accountSourceId;
    if (targetId !== pocketId || tx.amount.isZero()) {
      return null;
    }
    if (tx.amount.isPositive()) {
      return {
        direction: "DEBIT",
        amount: tx.amount,
        signedDelta: tx.amount,
      };
    }
    const absAmount = tx.amount.abs();
    return {
      direction: "CREDIT",
      amount: absAmount,
      signedDelta: tx.amount,
    };
  }

  // Inflow into pocket
  if (tx.accountDestId === pocketId && tx.accountSourceId !== pocketId) {
    return {
      direction: "DEBIT",
      amount: tx.amount,
      signedDelta: tx.amount,
    };
  }

  // Withdrawal out of pocket
  if (tx.accountSourceId === pocketId && tx.accountDestId !== pocketId) {
    return {
      direction: "CREDIT",
      amount: tx.amount,
      signedDelta: tx.amount.negate(),
    };
  }

  return null;
}

/**
 * Computes opening balance, monthly inflows (Debit), withdrawals (Credit),
 * net cashflow, chronological running balances, and monthly history for a pocket.
 */
export function computePocketSummary(
  pocket: SavingsPocketAccount,
  transactions: readonly PocketRawTransaction[],
  periodYm: string | null,
): PocketSummary {
  const sorted = [...transactions].sort((a, b) => {
    const diff = a.date.getTime() - b.date.getTime();
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  const classified: Array<{
    tx: PocketRawTransaction;
    movement: ClassifiedPocketMovement;
  }> = [];

  for (const tx of sorted) {
    const movement = classifyPocketMovement(pocket.id, tx);
    if (movement) {
      classified.push({ tx, movement });
    }
  }

  // Derive exact initial opening balance prior to all recorded transactions
  const totalRecordedDelta = Money.sum(
    classified.map((item) => item.movement.signedDelta),
  );
  const initialOpeningBalance = pocket.balance.subtract(totalRecordedDelta);

  let runningBalance = initialOpeningBalance;
  const allEntries: PocketLedgerEntry[] = [];
  const monthlyMap = new Map<
    string,
    { inflow: Money; withdrawal: Money; closingBalance: Money }
  >();

  let openingBalanceForPeriod = initialOpeningBalance;
  let periodInflow = Money.zero();
  let periodWithdrawal = Money.zero();

  for (const { tx, movement } of classified) {
    runningBalance = runningBalance.add(movement.signedDelta);

    const monthBucket = monthlyMap.get(tx.periodYm) ?? {
      inflow: Money.zero(),
      withdrawal: Money.zero(),
      closingBalance: runningBalance,
    };

    if (movement.direction === "DEBIT") {
      monthBucket.inflow = monthBucket.inflow.add(movement.amount);
    } else {
      monthBucket.withdrawal = monthBucket.withdrawal.add(movement.amount);
    }
    monthBucket.closingBalance = runningBalance;
    monthlyMap.set(tx.periodYm, monthBucket);

    const entry: PocketLedgerEntry = {
      transactionId: tx.id,
      date: tx.date,
      periodYm: tx.periodYm,
      type: tx.type,
      direction: movement.direction,
      amount: movement.amount,
      runningBalance,
      categoryId: tx.categoryId,
      categoryName: tx.categoryName,
      memberId: tx.memberId,
      memberName: tx.memberName,
      note: tx.note,
    };
    allEntries.push(entry);

    if (periodYm !== null) {
      if (tx.periodYm < periodYm) {
        openingBalanceForPeriod = runningBalance;
      } else if (tx.periodYm === periodYm) {
        if (movement.direction === "DEBIT") {
          periodInflow = periodInflow.add(movement.amount);
        } else {
          periodWithdrawal = periodWithdrawal.add(movement.amount);
        }
      }
    } else {
      if (movement.direction === "DEBIT") {
        periodInflow = periodInflow.add(movement.amount);
      } else {
        periodWithdrawal = periodWithdrawal.add(movement.amount);
      }
    }
  }

  const periodNetCashflow = periodInflow.subtract(periodWithdrawal);
  const closingBalance =
    periodYm !== null
      ? openingBalanceForPeriod.add(periodNetCashflow)
      : pocket.balance;

  const monthlyHistory: MonthlyCashflowPoint[] = Array.from(
    monthlyMap.entries(),
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, stats]) => ({
      periodYm: month,
      inflow: stats.inflow,
      withdrawal: stats.withdrawal,
      netCashflow: stats.inflow.subtract(stats.withdrawal),
      closingBalance: stats.closingBalance,
    }));

  const entries =
    periodYm !== null
      ? allEntries.filter((entry) => entry.periodYm === periodYm)
      : allEntries;

  return {
    accountId: pocket.id,
    name: pocket.name,
    type: pocket.type,
    isShared: pocket.isShared,
    isEmergencyFund: pocket.isEmergencyFund,
    isActive: pocket.isActive,
    openingBalance: openingBalanceForPeriod,
    periodInflow,
    periodWithdrawal,
    periodNetCashflow,
    closingBalance,
    currentBalance: pocket.balance,
    monthlyHistory,
    entries,
  };
}

/**
 * Computes accumulated sinking fund allocations, spending, running balance,
 * and monthly net cashflow for categories flagged `isSinkingFund = true`.
 */
export function computeSinkingFundSummary(
  raw: SinkingFundRawData,
  periodYm: string | null,
): SinkingFundSummary {
  const cumulativeAllocations =
    periodYm !== null
      ? raw.allocations.filter((a) => a.periodYm <= periodYm)
      : raw.allocations;
  const cumulativeExpenses =
    periodYm !== null
      ? raw.expenses.filter((e) => e.periodYm <= periodYm)
      : raw.expenses;

  const totalAllocated = Money.sum(
    cumulativeAllocations.map((a) => a.plannedAmount),
  );
  const totalSpent = Money.sum(cumulativeExpenses.map((e) => e.amount));
  const runningBalance = totalAllocated.subtract(totalSpent);

  const periodAllocations =
    periodYm !== null
      ? raw.allocations.filter((a) => a.periodYm === periodYm)
      : raw.allocations;
  const periodExpenses =
    periodYm !== null
      ? raw.expenses.filter((e) => e.periodYm === periodYm)
      : raw.expenses;

  const periodAllocated = Money.sum(
    periodAllocations.map((a) => a.plannedAmount),
  );
  const periodSpent = Money.sum(periodExpenses.map((e) => e.amount));
  const periodNetCashflow = periodAllocated.subtract(periodSpent);

  return {
    categoryId: raw.categoryId,
    categoryName: raw.categoryName,
    parentId: raw.parentId,
    isActive: raw.isActive,
    totalAllocated,
    totalSpent,
    runningBalance,
    periodAllocated,
    periodSpent,
    periodNetCashflow,
  };
}

export function aggregateSavingsSummary(params: {
  householdId: string;
  periodYm: string | null;
  pockets: readonly SavingsPocketAccount[];
  transactions: readonly PocketRawTransaction[];
  sinkingFunds: readonly SinkingFundRawData[];
}): SavingsSummary {
  const pocketSummaries = params.pockets.map((pocket) =>
    computePocketSummary(pocket, params.transactions, params.periodYm),
  );

  const sinkingFundSummaries = params.sinkingFunds.map((sf) =>
    computeSinkingFundSummary(sf, params.periodYm),
  );

  const totalPocketsBalance = Money.sum(
    pocketSummaries.map((p) => p.closingBalance),
  );
  const totalEmergencyFundBalance = Money.sum(
    pocketSummaries
      .filter((p) => p.isEmergencyFund)
      .map((p) => p.closingBalance),
  );
  const totalNonEmergencyPocketsBalance = Money.sum(
    pocketSummaries
      .filter((p) => !p.isEmergencyFund)
      .map((p) => p.closingBalance),
  );
  const totalSinkingFundBalance = Money.sum(
    sinkingFundSummaries.map((sf) => sf.runningBalance),
  );
  const periodInflow = Money.sum(pocketSummaries.map((p) => p.periodInflow));
  const periodWithdrawal = Money.sum(
    pocketSummaries.map((p) => p.periodWithdrawal),
  );
  const periodNetCashflow = periodInflow.subtract(periodWithdrawal);

  return {
    householdId: params.householdId,
    periodYm: params.periodYm,
    pockets: pocketSummaries,
    sinkingFunds: sinkingFundSummaries,
    totals: {
      totalPocketsBalance,
      totalEmergencyFundBalance,
      totalNonEmergencyPocketsBalance,
      totalSinkingFundBalance,
      periodInflow,
      periodWithdrawal,
      periodNetCashflow,
    },
  };
}
