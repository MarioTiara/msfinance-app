import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  CategoryEntity,
  CategoryType,
  IncomeClass,
} from "@/modules/budgeting/domain/category.entity";
import type { Money } from "@/shared/domain/money";
import type {
  AccountBalanceDelta,
  CoreTransactionType,
  TransactionEntity,
  TransactionType,
} from "./transaction.entity";

export interface ListTransactionsFilter {
  periodYm?: string;
  type?: TransactionType;
  categoryId?: string;
  accountId?: string;
  memberId?: string;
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
  type: CoreTransactionType;
  amount: Money;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  isReimbursable: boolean;
  isSplit: boolean;
  note: string | null;
  createdBy: string;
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
