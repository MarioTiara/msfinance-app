import { z } from "zod";
import type { AccountType } from "@/modules/budgeting/domain/account.entity";
import type {
  MonthlyCashflowPoint,
  PocketEntryDirection,
  PocketLedgerEntry,
  PocketSummary,
  SavingsSummary,
  SinkingFundSummary,
} from "@/modules/ledger/domain/savings-summary.entity";
import type { TransactionType } from "@/modules/ledger/domain/transaction.entity";

export const SavingsSummaryQuerySchema = z.object({
  periodYm: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "periodYm must match YYYY-MM format")
    .optional(),
  accountId: z.string().trim().min(1).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

export type SavingsSummaryQueryDto = z.infer<typeof SavingsSummaryQuerySchema>;

export interface PocketLedgerEntryDto {
  transactionId: string;
  date: string;
  periodYm: string;
  type: TransactionType;
  direction: PocketEntryDirection;
  amount: string;
  runningBalance: string;
  categoryId: string | null;
  categoryName: string | null;
  memberId: string;
  memberName: string;
  note: string | null;
}

export interface MonthlyCashflowPointDto {
  periodYm: string;
  inflow: string;
  withdrawal: string;
  netCashflow: string;
  closingBalance: string;
}

export interface PocketSummaryDto {
  accountId: string;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  isActive: boolean;
  openingBalance: string;
  periodInflow: string;
  periodWithdrawal: string;
  periodNetCashflow: string;
  closingBalance: string;
  currentBalance: string;
  monthlyHistory: MonthlyCashflowPointDto[];
  entries: PocketLedgerEntryDto[];
}

export interface SinkingFundSummaryDto {
  categoryId: string;
  categoryName: string;
  parentId: string | null;
  isActive: boolean;
  totalAllocated: string;
  totalSpent: string;
  runningBalance: string;
  periodAllocated: string;
  periodSpent: string;
  periodNetCashflow: string;
}

export interface SavingsSummaryDto {
  householdId: string;
  periodYm: string | null;
  pockets: PocketSummaryDto[];
  sinkingFunds: SinkingFundSummaryDto[];
  totals: {
    totalPocketsBalance: string;
    totalEmergencyFundBalance: string;
    totalNonEmergencyPocketsBalance: string;
    totalSinkingFundBalance: string;
    periodInflow: string;
    periodWithdrawal: string;
    periodNetCashflow: string;
  };
}

function toEntryDto(entry: PocketLedgerEntry): PocketLedgerEntryDto {
  return {
    transactionId: entry.transactionId,
    date: entry.date.toISOString(),
    periodYm: entry.periodYm,
    type: entry.type,
    direction: entry.direction,
    amount: entry.amount.toDecimalString(),
    runningBalance: entry.runningBalance.toDecimalString(),
    categoryId: entry.categoryId,
    categoryName: entry.categoryName,
    memberId: entry.memberId,
    memberName: entry.memberName,
    note: entry.note,
  };
}

function toMonthlyPointDto(
  point: MonthlyCashflowPoint,
): MonthlyCashflowPointDto {
  return {
    periodYm: point.periodYm,
    inflow: point.inflow.toDecimalString(),
    withdrawal: point.withdrawal.toDecimalString(),
    netCashflow: point.netCashflow.toDecimalString(),
    closingBalance: point.closingBalance.toDecimalString(),
  };
}

function toPocketDto(pocket: PocketSummary): PocketSummaryDto {
  return {
    accountId: pocket.accountId,
    name: pocket.name,
    type: pocket.type,
    isShared: pocket.isShared,
    isEmergencyFund: pocket.isEmergencyFund,
    isActive: pocket.isActive,
    openingBalance: pocket.openingBalance.toDecimalString(),
    periodInflow: pocket.periodInflow.toDecimalString(),
    periodWithdrawal: pocket.periodWithdrawal.toDecimalString(),
    periodNetCashflow: pocket.periodNetCashflow.toDecimalString(),
    closingBalance: pocket.closingBalance.toDecimalString(),
    currentBalance: pocket.currentBalance.toDecimalString(),
    monthlyHistory: pocket.monthlyHistory.map(toMonthlyPointDto),
    entries: pocket.entries.map(toEntryDto),
  };
}

function toSinkingFundDto(sf: SinkingFundSummary): SinkingFundSummaryDto {
  return {
    categoryId: sf.categoryId,
    categoryName: sf.categoryName,
    parentId: sf.parentId,
    isActive: sf.isActive,
    totalAllocated: sf.totalAllocated.toDecimalString(),
    totalSpent: sf.totalSpent.toDecimalString(),
    runningBalance: sf.runningBalance.toDecimalString(),
    periodAllocated: sf.periodAllocated.toDecimalString(),
    periodSpent: sf.periodSpent.toDecimalString(),
    periodNetCashflow: sf.periodNetCashflow.toDecimalString(),
  };
}

export function toSavingsSummaryDto(summary: SavingsSummary): SavingsSummaryDto {
  return {
    householdId: summary.householdId,
    periodYm: summary.periodYm,
    pockets: summary.pockets.map(toPocketDto),
    sinkingFunds: summary.sinkingFunds.map(toSinkingFundDto),
    totals: {
      totalPocketsBalance: summary.totals.totalPocketsBalance.toDecimalString(),
      totalEmergencyFundBalance:
        summary.totals.totalEmergencyFundBalance.toDecimalString(),
      totalNonEmergencyPocketsBalance:
        summary.totals.totalNonEmergencyPocketsBalance.toDecimalString(),
      totalSinkingFundBalance:
        summary.totals.totalSinkingFundBalance.toDecimalString(),
      periodInflow: summary.totals.periodInflow.toDecimalString(),
      periodWithdrawal: summary.totals.periodWithdrawal.toDecimalString(),
      periodNetCashflow: summary.totals.periodNetCashflow.toDecimalString(),
    },
  };
}
