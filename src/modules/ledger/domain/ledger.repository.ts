import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  CategoryEntity,
  CategoryType,
  IncomeClass,
} from "@/modules/budgeting/domain/category.entity";
import type {
  LoanEntity,
  LoanInstallmentEntity,
  LoanStatus,
} from "@/modules/debt/domain/loan.entity";
import type { FinancialTargetDelta } from "@/modules/wealth/domain/financial-target.entity";
import type {
  InvestmentInstrumentType,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type { Money } from "@/shared/domain/money";
import type {
  AccountBalanceDelta,
  RecordableTransactionType,
  TransactionEntity,
  TransactionType,
} from "./transaction.entity";

export interface ListTransactionsFilter {
  periodYm?: string;
  type?: TransactionType;
  categoryId?: string;
  accountId?: string;
  memberId?: string;
  eventBudgetId?: string;
  visibleMemberIds?: readonly string[];
  allowedCategoryIds?: readonly string[];
  page: number;
  limit: number;
}

export interface ListTransactionsResult {
  items: TransactionEntity[];
  total: number;
}

export interface CreateTransactionLineInput {
  memberId: string;
  date: Date;
  periodYm: string;
  type: RecordableTransactionType;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId?: string | null;
  eventBudgetId?: string | null;
  eventBudgetItemId?: string | null;
  loanInstallmentId?: string | null;
  isReimbursable: boolean;
  isSplit: boolean;
  note: string | null;
  createdBy: string;
}

export interface LoanInstallmentWithLoan {
  installment: LoanInstallmentEntity;
  loan: LoanEntity;
  unpaidInstallmentsCount: number;
}

export interface QuickAddCategoryData {
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parentId: string | null;
  name: string;
  description: string | null;
  isSinkingFund: boolean;
}

export interface UpdateTransactionData {
  date: Date;
  periodYm: string;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId?: string | null;
  eventBudgetId?: string | null;
  eventBudgetItemId?: string | null;
  isReimbursable: boolean;
  isSplit: boolean;
  note: string | null;
  updatedBy: string;
}

/**
 * Transaction-scoped repository operations executed inside a single ACID unit of work.
 */
export interface LedgerUnitOfWork {
  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;
  applyAccountBalanceDeltas(
    householdId: string,
    deltas: readonly AccountBalanceDelta[],
  ): Promise<void>;
  findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;
  findDuplicateCategory(
    householdId: string,
    type: CategoryType,
    name: string,
    parentId: string | null,
  ): Promise<CategoryEntity | null>;
  createCategory(
    householdId: string,
    input: QuickAddCategoryData,
  ): Promise<CategoryEntity>;
  memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean>;
  findTransactionById(
    householdId: string,
    transactionId: string,
  ): Promise<TransactionEntity | null>;
  createTransaction(
    householdId: string,
    input: CreateTransactionLineInput,
  ): Promise<TransactionEntity>;
  updateTransaction(
    householdId: string,
    transactionId: string,
    input: UpdateTransactionData,
  ): Promise<TransactionEntity | null>;
  deleteTransaction(
    householdId: string,
    transactionId: string,
  ): Promise<boolean>;
  ensureMonthlyBudgetForPeriod(
    householdId: string,
    periodYm: string,
  ): Promise<void>;
  evaluateBudgetThresholdAlerts?(
    householdId: string,
    periodYm: string,
    categoryId: string,
  ): Promise<CreatedBudgetAlertDispatch[]>;
  findLoanInstallmentWithLoan(
    householdId: string,
    installmentId: string,
  ): Promise<LoanInstallmentWithLoan | null>;
  markLoanInstallmentPaid(
    householdId: string,
    installmentId: string,
    paidAt: Date,
  ): Promise<LoanInstallmentEntity>;
  markLoanInstallmentUnpaid(
    householdId: string,
    installmentId: string,
  ): Promise<LoanInstallmentEntity>;
  updateLoanRemainingAndStatus(
    householdId: string,
    loanId: string,
    remainingPrincipal: Money,
    status: LoanStatus,
  ): Promise<LoanEntity>;
  setCreditCardAvailableLimit(
    householdId: string,
    accountId: string,
    availableLimit: Money,
  ): Promise<AccountEntity>;
  findInvestmentByTransactionId(
    householdId: string,
    transactionId: string,
  ): Promise<InvestmentWithTransactionEntity | null>;
  listInstrumentInvestments(
    householdId: string,
    instrumentType: InvestmentInstrumentType,
    tickerOrName: string,
  ): Promise<InvestmentWithTransactionEntity[]>;
  requireActiveFinancialTarget(
    householdId: string,
    financialTargetId: string,
  ): Promise<void>;
  applyFinancialTargetDeltas(
    householdId: string,
    deltas: readonly FinancialTargetDelta[],
  ): Promise<void>;
  resolveAndValidateEventBudgetLink(
    householdId: string,
    eventBudgetId: string | null,
    eventBudgetItemId: string | null,
  ): Promise<{ eventBudgetId: string | null; eventBudgetItemId: string | null }>;
}

export interface LedgerRepository {
  list(
    householdId: string,
    filter: ListTransactionsFilter,
  ): Promise<ListTransactionsResult>;
  findById(
    householdId: string,
    transactionId: string,
  ): Promise<TransactionEntity | null>;
  runInTransaction<T>(
    work: (uow: LedgerUnitOfWork) => Promise<T>,
  ): Promise<T>;
}
