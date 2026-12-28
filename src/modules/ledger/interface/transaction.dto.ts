import { z } from "zod";
import {
  CATEGORY_TYPES,
  INCOME_CLASSES,
} from "@/modules/budgeting/domain/category.entity";
import {
  ALL_TRANSACTION_TYPES,
  CORE_TRANSACTION_TYPES,
  type AccountBalanceDelta,
  type TransactionEntity,
  type TransactionType,
} from "@/modules/ledger/domain/transaction.entity";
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

export const QuickAddCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters")
    .max(100, "Category name must be at most 100 characters"),
  type: z.enum(CATEGORY_TYPES).optional(),
  parentId: z.string().trim().min(1).nullable().optional().default(null),
  incomeClass: z.enum(INCOME_CLASSES).nullable().optional().default(null),
  description: z.string().trim().max(255).nullable().optional().default(null),
  isSinkingFund: z.boolean().optional().default(false),
});

export type QuickAddCategoryDto = z.infer<typeof QuickAddCategorySchema>;

export const CreateTransactionSchema = z
  .object({
    date: DateInputSchema.optional().default(() => new Date()),
    type: z.enum(CORE_TRANSACTION_TYPES),
    amount: MoneyValueSchema.optional(),
    actualBalance: MoneyValueSchema.optional(),
    memberId: z.string().trim().min(1).optional(),
    categoryId: z.string().trim().min(1).nullable().optional().default(null),
    quickAddCategory: QuickAddCategorySchema.optional(),
    accountSourceId: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .default(null),
    accountDestId: z.string().trim().min(1).nullable().optional().default(null),
    adminFee: MoneyValueSchema.nullable().optional().default(null),
    adminFeeCategoryId: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .default(null),
    incomeCategoryId: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .default(null),
    isReimbursable: z.boolean().optional().default(false),
    isSplit: z.boolean().optional().default(false),
    note: z.string().trim().max(500).nullable().optional().default(null),
  })
  .superRefine((data, ctx) => {
    if (data.categoryId && data.quickAddCategory) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quickAddCategory"],
        message: "Provide either categoryId or quickAddCategory, not both",
      });
    }

    if (data.type === "ADJUSTMENT") {
      if (data.amount === undefined && data.actualBalance === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["actualBalance"],
          message: "ADJUSTMENT requires either actualBalance or amount",
        });
      }
      if (data.amount !== undefined && data.actualBalance !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["actualBalance"],
          message: "Provide either actualBalance or amount, not both",
        });
      }
    } else {
      if (data.amount === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["amount"],
          message: "amount is required",
        });
      }
      if (data.actualBalance !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["actualBalance"],
          message: "actualBalance is only supported for ADJUSTMENT",
        });
      }
    }
  });

export type CreateTransactionDto = z.infer<typeof CreateTransactionSchema>;

export const UpdateTransactionSchema = z
  .object({
    date: DateInputSchema.optional(),
    amount: MoneyValueSchema.optional(),
    actualBalance: MoneyValueSchema.optional(),
    categoryId: z.string().trim().min(1).nullable().optional(),
    accountSourceId: z.string().trim().min(1).nullable().optional(),
    accountDestId: z.string().trim().min(1).nullable().optional(),
    isReimbursable: z.boolean().optional(),
    isSplit: z.boolean().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (data) =>
      data.date !== undefined ||
      data.amount !== undefined ||
      data.actualBalance !== undefined ||
      data.categoryId !== undefined ||
      data.accountSourceId !== undefined ||
      data.accountDestId !== undefined ||
      data.isReimbursable !== undefined ||
      data.isSplit !== undefined ||
      data.note !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateTransactionDto = z.infer<typeof UpdateTransactionSchema>;

export const ListTransactionsQuerySchema = z.object({
  periodYm: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "periodYm must match YYYY-MM format")
    .optional(),
  type: z.enum(ALL_TRANSACTION_TYPES).optional(),
  categoryId: z.string().trim().min(1).optional(),
  accountId: z.string().trim().min(1).optional(),
  memberId: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export type ListTransactionsQueryDto = z.infer<
  typeof ListTransactionsQuerySchema
>;

export interface TransactionDto {
  id: string;
  householdId: string;
  memberId: string;
  date: string;
  periodYm: string;
  type: TransactionType;
  amount: string;
  categoryId: string | null;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId: string | null;
  eventBudgetId: string | null;
  eventBudgetItemId: string | null;
  loanInstallmentId: string | null;
  isReimbursable: boolean;
  isSplit: boolean;
  note: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BalanceDeltaDto {
  accountId: string;
  delta: string;
}

export interface RecordTransactionResponseDto {
  transaction: TransactionDto;
  companionTransactions: TransactionDto[];
  createdCategoryId: string | null;
}

export interface DeleteTransactionResponseDto {
  deleted: true;
  id: string;
  reversedDeltas: BalanceDeltaDto[];
}

export function toTransactionDto(entity: TransactionEntity): TransactionDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    memberId: entity.memberId,
    date: entity.date.toISOString(),
    periodYm: entity.periodYm,
    type: entity.type,
    amount: entity.amount.toDecimalString(),
    categoryId: entity.categoryId,
    accountSourceId: entity.accountSourceId,
    accountDestId: entity.accountDestId,
    financialTargetId: entity.financialTargetId,
    eventBudgetId: entity.eventBudgetId,
    eventBudgetItemId: entity.eventBudgetItemId,
    loanInstallmentId: entity.loanInstallmentId,
    isReimbursable: entity.isReimbursable,
    isSplit: entity.isSplit,
    note: entity.note,
    createdBy: entity.createdBy,
    updatedBy: entity.updatedBy,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toBalanceDeltaDto(
  delta: AccountBalanceDelta,
): BalanceDeltaDto {
  return {
    accountId: delta.accountId,
    delta: delta.delta.toDecimalString(),
  };
}
