import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import type { Money } from "@/shared/domain/money";
import type {
  GeneratedInstallmentSpec,
  LoanPaymentScheme,
  LoanStatus,
  LoanSummaryEntity,
  LoanType,
  LoanWithInstallmentsEntity,
} from "./loan.entity";

export interface ListLoansFilter {
  status?: LoanStatus;
  type?: LoanType;
  paymentScheme?: LoanPaymentScheme;
  accountId?: string;
  /**
   * When set (for non-owner MEMBER), excludes loans linked to personal accounts
   * not owned by a visible member.
   */
  visibleMemberIds?: readonly string[];
  /**
   * When set (for category-restricted MEMBER), scopes loans to those whose
   * categoryId is in allowedCategoryIds.
   */
  allowedCategoryIds?: readonly string[];
}

export interface CreateLoanRecordInput {
  accountId: string | null;
  categoryId: string | null;
  name: string;
  type: LoanType;
  paymentScheme: LoanPaymentScheme;
  principalAmount: Money;
  totalPayable: Money;
  remainingPrincipal: Money;
  tenorMonth: number;
  installmentAmount: Money;
  interestRate: string | null;
  dueDay: number | null;
  startDate: Date;
  installments: readonly GeneratedInstallmentSpec[];
}

export interface UpdateLoanRecordInput {
  name?: string;
  categoryId?: string | null;
  dueDay?: number | null;
  interestRate?: string | null;
  status?: LoanStatus;
}

export interface LoanUnitOfWork {
  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;
  findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;
  deductCreditCardAvailableLimit(
    householdId: string,
    accountId: string,
    amount: Money,
  ): Promise<AccountEntity>;
  createLoanWithInstallments(
    householdId: string,
    input: CreateLoanRecordInput,
  ): Promise<LoanWithInstallmentsEntity>;
}

export interface LoanRepository {
  list(
    householdId: string,
    filter?: ListLoansFilter,
  ): Promise<LoanSummaryEntity[]>;
  findByIdWithInstallments(
    householdId: string,
    loanId: string,
  ): Promise<LoanWithInstallmentsEntity | null>;
  findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;
  findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;
  update(
    householdId: string,
    loanId: string,
    input: UpdateLoanRecordInput,
  ): Promise<LoanWithInstallmentsEntity | null>;
  runInTransaction<T>(fn: (uow: LoanUnitOfWork) => Promise<T>): Promise<T>;
}
