import { z } from "zod";
import {
  LOAN_PAYMENT_SCHEMES,
  LOAN_STATUSES,
  LOAN_TYPES,
  type InstallmentStatus,
  type LoanInstallmentEntity,
  type LoanPaymentScheme,
  type LoanStatus,
  type LoanSummaryEntity,
  type LoanType,
  type LoanWithInstallmentsEntity,
} from "@/modules/debt/domain/loan.entity";
import { Money } from "@/shared/domain/money";

const MoneyValueSchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx): Money => {
    try {
      return Money.fromDecimalLike(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid monetary amount",
      });
      return z.NEVER;
    }
  });

const DateInputSchema = z
  .union([z.string().min(1), z.date()])
  .transform((value, ctx): Date => {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid ISO date value",
      });
      return z.NEVER;
    }
    return parsed;
  });

const InterestRateSchema = z.union([z.string().trim().min(1), z.number()]);

export const CreateLoanSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Loan name must be at least 2 characters")
    .max(120, "Loan name must be at most 120 characters"),
  type: z.enum(LOAN_TYPES),
  paymentScheme: z.enum(LOAN_PAYMENT_SCHEMES),
  accountId: z.string().trim().min(1).nullable().optional().default(null),
  categoryId: z.string().trim().min(1).nullable().optional().default(null),
  principalAmount: MoneyValueSchema,
  totalPayable: MoneyValueSchema.nullable().optional().default(null),
  tenorMonth: z.number().int().min(1).max(600).nullable().optional().default(null),
  installmentAmount: MoneyValueSchema.nullable().optional().default(null),
  interestRate: InterestRateSchema.nullable().optional().default(null),
  dueDay: z.number().int().min(1).max(31).nullable().optional().default(null),
  dueDate: DateInputSchema.nullable().optional().default(null),
  startDate: DateInputSchema.optional().default(() => new Date()),
});

export type CreateLoanDto = z.infer<typeof CreateLoanSchema>;

export const UpdateLoanSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Loan name must be at least 2 characters")
      .max(120, "Loan name must be at most 120 characters")
      .optional(),
    categoryId: z.string().trim().min(1).nullable().optional(),
    dueDay: z.number().int().min(1).max(31).nullable().optional(),
    interestRate: InterestRateSchema.nullable().optional(),
    status: z.enum(LOAN_STATUSES).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.categoryId !== undefined ||
      data.dueDay !== undefined ||
      data.interestRate !== undefined ||
      data.status !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateLoanDto = z.infer<typeof UpdateLoanSchema>;

export const ListLoansQuerySchema = z.object({
  status: z.enum(LOAN_STATUSES).optional(),
  type: z.enum(LOAN_TYPES).optional(),
  paymentScheme: z.enum(LOAN_PAYMENT_SCHEMES).optional(),
  accountId: z.string().trim().min(1).optional(),
});

export type ListLoansQueryDto = z.infer<typeof ListLoansQuerySchema>;

export const PayLoanInstallmentSchema = z.object({
  accountSourceId: z
    .string()
    .trim()
    .min(1, "accountSourceId is required"),
  amount: MoneyValueSchema.nullable().optional().default(null),
  date: DateInputSchema.optional().default(() => new Date()),
  categoryId: z.string().trim().min(1).nullable().optional(),
  memberId: z.string().trim().min(1).optional(),
  note: z.string().trim().max(500).nullable().optional().default(null),
});

export type PayLoanInstallmentDto = z.infer<typeof PayLoanInstallmentSchema>;

export interface DebtPaymentLoanSnapshotDto {
  id: string;
  name: string;
  status: LoanStatus;
  remainingPrincipal: string;
  accountId: string | null;
  accountAvailableLimit: string | null;
}

export interface LoanInstallmentDto {
  id: string;
  householdId: string;
  loanId: string;
  installmentNo: number;
  dueDate: string;
  principalAmount: string;
  interestAmount: string;
  totalAmount: string;
  status: InstallmentStatus;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoanSummaryDto {
  id: string;
  householdId: string;
  accountId: string | null;
  categoryId: string | null;
  name: string;
  type: LoanType;
  paymentScheme: LoanPaymentScheme;
  principalAmount: string;
  totalPayable: string;
  remainingPrincipal: string;
  tenorMonth: number;
  installmentAmount: string;
  interestRate: string | null;
  dueDay: number | null;
  status: LoanStatus;
  startDate: string;
  totalInstallmentsCount: number;
  paidInstallmentsCount: number;
  unpaidInstallmentsCount: number;
  nextDueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoanDetailDto {
  id: string;
  householdId: string;
  accountId: string | null;
  categoryId: string | null;
  name: string;
  type: LoanType;
  paymentScheme: LoanPaymentScheme;
  principalAmount: string;
  totalPayable: string;
  remainingPrincipal: string;
  tenorMonth: number;
  installmentAmount: string;
  interestRate: string | null;
  dueDay: number | null;
  status: LoanStatus;
  startDate: string;
  installments: LoanInstallmentDto[];
  accountAvailableLimit?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toLoanInstallmentDto(
  entity: LoanInstallmentEntity,
): LoanInstallmentDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    loanId: entity.loanId,
    installmentNo: entity.installmentNo,
    dueDate: entity.dueDate.toISOString(),
    principalAmount: entity.principalAmount.toDecimalString(),
    interestAmount: entity.interestAmount.toDecimalString(),
    totalAmount: entity.totalAmount.toDecimalString(),
    status: entity.status,
    paidAt: entity.paidAt?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toLoanSummaryDto(entity: LoanSummaryEntity): LoanSummaryDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    accountId: entity.accountId,
    categoryId: entity.categoryId,
    name: entity.name,
    type: entity.type,
    paymentScheme: entity.paymentScheme,
    principalAmount: entity.principalAmount.toDecimalString(),
    totalPayable: entity.totalPayable.toDecimalString(),
    remainingPrincipal: entity.remainingPrincipal.toDecimalString(),
    tenorMonth: entity.tenorMonth,
    installmentAmount: entity.installmentAmount.toDecimalString(),
    interestRate: entity.interestRate,
    dueDay: entity.dueDay,
    status: entity.status,
    startDate: entity.startDate.toISOString(),
    totalInstallmentsCount: entity.progress.totalInstallmentsCount,
    paidInstallmentsCount: entity.progress.paidInstallmentsCount,
    unpaidInstallmentsCount: entity.progress.unpaidInstallmentsCount,
    nextDueDate: entity.progress.nextDueDate?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toLoanDetailDto(
  entity: LoanWithInstallmentsEntity,
  options?: { accountAvailableLimit?: string | null },
): LoanDetailDto {
  const dto: LoanDetailDto = {
    id: entity.id,
    householdId: entity.householdId,
    accountId: entity.accountId,
    categoryId: entity.categoryId,
    name: entity.name,
    type: entity.type,
    paymentScheme: entity.paymentScheme,
    principalAmount: entity.principalAmount.toDecimalString(),
    totalPayable: entity.totalPayable.toDecimalString(),
    remainingPrincipal: entity.remainingPrincipal.toDecimalString(),
    tenorMonth: entity.tenorMonth,
    installmentAmount: entity.installmentAmount.toDecimalString(),
    interestRate: entity.interestRate,
    dueDay: entity.dueDay,
    status: entity.status,
    startDate: entity.startDate.toISOString(),
    installments: entity.installments.map(toLoanInstallmentDto),
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };

  if (options?.accountAvailableLimit !== undefined) {
    dto.accountAvailableLimit = options.accountAvailableLimit;
  }

  return dto;
}
