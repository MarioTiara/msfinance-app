import type { AccountType } from "@/modules/budgeting/domain/account.entity";
import type { Money } from "@/shared/domain/money";
import type { TransactionType } from "./transaction.entity";

export type PocketEntryDirection = "DEBIT" | "CREDIT";

export interface SavingsPocketAccount {
  id: string;
  householdId: string;
  ownerMemberId: string | null;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  balance: Money;
  isActive: boolean;
}

export interface PocketRawTransaction {
  id: string;
  date: Date;
  periodYm: string;
  type: TransactionType;
  amount: Money;
  accountSourceId: string | null;
  accountDestId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  memberId: string;
  memberName: string;
  note: string | null;
}

export interface PocketLedgerEntry {
  transactionId: string;
  date: Date;
  periodYm: string;
  type: TransactionType;
  direction: PocketEntryDirection; // DEBIT = inflow, CREDIT = withdrawal
  amount: Money;
  runningBalance: Money;
  categoryId: string | null;
  categoryName: string | null;
  memberId: string;
  memberName: string;
  note: string | null;
}

export interface MonthlyCashflowPoint {
  periodYm: string;
  inflow: Money; // Debit
  withdrawal: Money; // Credit
  netCashflow: Money; // inflow - withdrawal
  closingBalance: Money;
}

export interface PocketSummary {
  accountId: string;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  isActive: boolean;
  openingBalance: Money;
  periodInflow: Money;
  periodWithdrawal: Money;
  periodNetCashflow: Money;
  closingBalance: Money;
  currentBalance: Money;
  monthlyHistory: MonthlyCashflowPoint[];
  entries: PocketLedgerEntry[];
}

export interface SinkingFundRawData {
  categoryId: string;
  categoryName: string;
  parentId: string | null;
  isActive: boolean;
  allocations: Array<{ periodYm: string; plannedAmount: Money }>;
  expenses: Array<{ periodYm: string; amount: Money }>;
}

export interface SinkingFundSummary {
  categoryId: string;
  categoryName: string;
  parentId: string | null;
  isActive: boolean;
  totalAllocated: Money;
  totalSpent: Money;
  runningBalance: Money;
  periodAllocated: Money;
  periodSpent: Money;
  periodNetCashflow: Money;
}

export interface SavingsSummary {
  householdId: string;
  periodYm: string | null;
  pockets: PocketSummary[];
  sinkingFunds: SinkingFundSummary[];
  totals: {
    totalPocketsBalance: Money;
    totalEmergencyFundBalance: Money;
    totalNonEmergencyPocketsBalance: Money;
    totalSinkingFundBalance: Money;
    periodInflow: Money;
    periodWithdrawal: Money;
    periodNetCashflow: Money;
  };
}
