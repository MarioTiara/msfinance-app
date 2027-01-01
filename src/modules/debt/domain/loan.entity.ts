import type { Money } from "@/shared/domain/money";

export const LOAN_TYPES = ["BANK_LOAN", "CREDIT_CARD", "OTHER"] as const;
export type LoanType = (typeof LOAN_TYPES)[number];

export const LOAN_PAYMENT_SCHEMES = [
  "FIXED",
  "CC_FULL",
  "CC_INSTALLMENT",
] as const;
export type LoanPaymentScheme = (typeof LOAN_PAYMENT_SCHEMES)[number];

export const LOAN_STATUSES = ["ACTIVE", "PAID_OFF"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export const INSTALLMENT_STATUSES = ["UNPAID", "PAID"] as const;
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number];

export interface LoanInstallmentEntity {
  id: string;
  householdId: string;
  loanId: string;
  installmentNo: number;
  dueDate: Date;
  principalAmount: Money;
  interestAmount: Money;
  totalAmount: Money;
  status: InstallmentStatus;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LoanEntity {
  id: string;
  householdId: string;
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
  status: LoanStatus;
  startDate: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface LoanInstallmentProgress {
  totalInstallmentsCount: number;
  paidInstallmentsCount: number;
  unpaidInstallmentsCount: number;
  nextDueDate: Date | null;
}

export interface LoanSummaryEntity extends LoanEntity {
  progress: LoanInstallmentProgress;
}

export interface LoanWithInstallmentsEntity extends LoanEntity {
  installments: LoanInstallmentEntity[];
}

export interface GeneratedInstallmentSpec {
  installmentNo: number;
  dueDate: Date;
  principalAmount: Money;
  interestAmount: Money;
  totalAmount: Money;
}

export interface ComputedLoanCreationPlan {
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
  installments: GeneratedInstallmentSpec[];
  /**
   * Amount to deduct from linked CREDIT_CARD account's `availableLimit`.
   * Null for non-credit-card loans.
   */
  creditCardLimitDeduction: Money | null;
}
