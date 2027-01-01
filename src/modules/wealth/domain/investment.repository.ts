import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import type { Money } from "@/shared/domain/money";
import type { FinancialTargetDelta } from "./financial-target.entity";
import type {
  AssetMarketValueEntity,
  InvestmentAction,
  InvestmentInstrumentType,
  InvestmentWithTransactionEntity,
} from "./investment.entity";

export interface ListInvestmentsFilter {
  instrumentType?: InvestmentInstrumentType;
  tickerOrName?: string;
  action?: InvestmentAction;
  financialTargetId?: string;
  visibleMemberIds?: readonly string[];
}

export interface CreateInvestmentTxInput {
  memberId: string;
  date: Date;
  periodYm: string;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId: string | null;
  note: string | null;
  createdBy: string;
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  action: InvestmentAction;
  units: string;
  unitPrice: Money;
  fee: Money;
  totalAmount: Money;
}

export interface InvestmentUnitOfWork {
  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;
  applyAccountBalanceDeltas(
    householdId: string,
    deltas: readonly AccountBalanceDelta[],
  ): Promise<void>;
  memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean>;
  financialTargetExistsInHousehold(
    householdId: string,
    financialTargetId: string,
  ): Promise<boolean>;
  requireActiveFinancialTarget(
    householdId: string,
    financialTargetId: string,
  ): Promise<void>;
  applyFinancialTargetDeltas(
    householdId: string,
    deltas: readonly FinancialTargetDelta[],
  ): Promise<void>;
  listInstrumentInvestments(
    householdId: string,
    instrumentType: InvestmentInstrumentType,
    tickerOrName: string,
  ): Promise<InvestmentWithTransactionEntity[]>;
  findInvestmentById(
    householdId: string,
    investmentId: string,
  ): Promise<InvestmentWithTransactionEntity | null>;
  createInvestmentWithTransaction(
    householdId: string,
    input: CreateInvestmentTxInput,
  ): Promise<{
    investment: InvestmentWithTransactionEntity;
    transaction: TransactionEntity;
  }>;
  deleteTransactionCascade(
    householdId: string,
    transactionId: string,
  ): Promise<boolean>;
}

export interface InvestmentRepository {
  list(
    householdId: string,
    filter?: ListInvestmentsFilter,
  ): Promise<InvestmentWithTransactionEntity[]>;
  findById(
    householdId: string,
    investmentId: string,
  ): Promise<InvestmentWithTransactionEntity | null>;
  listMarketValues(
    householdId: string,
    filter?: {
      instrumentType?: InvestmentInstrumentType;
      tickerOrName?: string;
    },
  ): Promise<AssetMarketValueEntity[]>;
  findMarketValueById(
    householdId: string,
    id: string,
  ): Promise<AssetMarketValueEntity | null>;
  findMarketValueByInstrument(
    householdId: string,
    instrumentType: InvestmentInstrumentType,
    tickerOrName: string,
  ): Promise<AssetMarketValueEntity | null>;
  createMarketValue(
    householdId: string,
    input: {
      instrumentType: InvestmentInstrumentType;
      tickerOrName: string;
      currentPrice: Money;
    },
  ): Promise<AssetMarketValueEntity>;
  upsertMarketValue(
    householdId: string,
    input: {
      instrumentType: InvestmentInstrumentType;
      tickerOrName: string;
      currentPrice: Money;
    },
  ): Promise<AssetMarketValueEntity>;
  updateMarketValue(
    householdId: string,
    id: string,
    input: { currentPrice: Money },
  ): Promise<AssetMarketValueEntity | null>;
  deleteMarketValue(householdId: string, id: string): Promise<boolean>;
  runInTransaction<T>(
    work: (uow: InvestmentUnitOfWork) => Promise<T>,
  ): Promise<T>;
}
