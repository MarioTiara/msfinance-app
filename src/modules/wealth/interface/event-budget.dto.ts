import { z } from "zod";
import {
  EVENT_BUDGET_STATUSES,
  type EventBudgetItemRealization,
  type EventBudgetRealizationStatus,
  type EventBudgetRealizationSummary,
  type EventBudgetStatus,
} from "@/modules/wealth/domain/event-budget.entity";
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

export const CreateEventBudgetItemSchema = z.object({
  itemName: z
    .string()
    .trim()
    .min(1, "Item name is required")
    .max(120, "Item name must be at most 120 characters"),
  plannedAmount: MoneyValueSchema,
  note: z.string().trim().max(300).nullable().optional().default(null),
});

export const UpsertEventBudgetItemSchema = z.object({
  id: z.string().trim().min(1).optional(),
  itemName: z
    .string()
    .trim()
    .min(1, "Item name is required")
    .max(120, "Item name must be at most 120 characters"),
  plannedAmount: MoneyValueSchema,
  note: z.string().trim().max(300).nullable().optional().default(null),
});

export const CreateEventBudgetSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Event budget name must be at least 2 characters")
    .max(120, "Event budget name must be at most 120 characters"),
  fundingSourceNote: z
    .string()
    .trim()
    .max(300)
    .nullable()
    .optional()
    .default(null),
  startDate: DateInputSchema.nullable().optional().default(null),
  endDate: DateInputSchema.nullable().optional().default(null),
  items: z.array(CreateEventBudgetItemSchema).optional().default([]),
});

export type CreateEventBudgetDto = z.infer<typeof CreateEventBudgetSchema>;

export const UpdateEventBudgetSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Event budget name must be at least 2 characters")
      .max(120, "Event budget name must be at most 120 characters")
      .optional(),
    fundingSourceNote: z.string().trim().max(300).nullable().optional(),
    status: z.enum(EVENT_BUDGET_STATUSES).optional(),
    startDate: DateInputSchema.nullable().optional(),
    endDate: DateInputSchema.nullable().optional(),
    items: z.array(UpsertEventBudgetItemSchema).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.fundingSourceNote !== undefined ||
      data.status !== undefined ||
      data.startDate !== undefined ||
      data.endDate !== undefined ||
      data.items !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateEventBudgetDto = z.infer<typeof UpdateEventBudgetSchema>;

export const ListEventBudgetsQuerySchema = z.object({
  status: z.enum(EVENT_BUDGET_STATUSES).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export type ListEventBudgetsQueryDto = z.infer<
  typeof ListEventBudgetsQuerySchema
>;

export interface EventBudgetItemRealizationDto {
  itemId: string;
  itemName: string;
  plannedAmount: string;
  actualAmount: string;
  remainingBalance: string;
  utilizationPercent: number;
  status: EventBudgetRealizationStatus;
  note: string | null;
  transactionCount: number;
}

export interface EventBudgetRealizationDto {
  id: string;
  householdId: string;
  name: string;
  fundingSourceNote: string | null;
  status: EventBudgetStatus;
  startDate: string | null;
  endDate: string | null;
  items: EventBudgetItemRealizationDto[];
  unallocatedExpenses: {
    actualAmount: string;
    transactionCount: number;
    transactions: {
      id: string;
      date: string;
      amount: string;
      memberId: string;
      memberName: string;
      note: string | null;
    }[];
  };
  totals: {
    totalPlanned: string;
    totalAllocatedActual: string;
    totalUnallocatedActual: string;
    totalActual: string;
    remainingBalance: string;
    utilizationPercent: number;
    status: EventBudgetRealizationStatus;
    transactionCount: number;
    isIsolatedFromMonthlyBudget: true;
  };
  createdAt: string;
  updatedAt: string;
}

function toItemDto(
  item: EventBudgetItemRealization,
): EventBudgetItemRealizationDto {
  return {
    itemId: item.itemId,
    itemName: item.itemName,
    plannedAmount: item.plannedAmount.toDecimalString(),
    actualAmount: item.actualAmount.toDecimalString(),
    remainingBalance: item.remainingBalance.toDecimalString(),
    utilizationPercent: item.utilizationPercent,
    status: item.status,
    note: item.note,
    transactionCount: item.transactionCount,
  };
}

export function toEventBudgetRealizationDto(
  summary: EventBudgetRealizationSummary,
): EventBudgetRealizationDto {
  return {
    id: summary.id,
    householdId: summary.householdId,
    name: summary.name,
    fundingSourceNote: summary.fundingSourceNote,
    status: summary.status,
    startDate: summary.startDate?.toISOString() ?? null,
    endDate: summary.endDate?.toISOString() ?? null,
    items: summary.items.map(toItemDto),
    unallocatedExpenses: {
      actualAmount: summary.unallocatedExpenses.actualAmount.toDecimalString(),
      transactionCount: summary.unallocatedExpenses.transactionCount,
      transactions: summary.unallocatedExpenses.transactions.map((tx) => ({
        id: tx.id,
        date: tx.date.toISOString(),
        amount: tx.amount.toDecimalString(),
        memberId: tx.memberId,
        memberName: tx.memberName,
        note: tx.note,
      })),
    },
    totals: {
      totalPlanned: summary.totals.totalPlanned.toDecimalString(),
      totalAllocatedActual:
        summary.totals.totalAllocatedActual.toDecimalString(),
      totalUnallocatedActual:
        summary.totals.totalUnallocatedActual.toDecimalString(),
      totalActual: summary.totals.totalActual.toDecimalString(),
      remainingBalance: summary.totals.remainingBalance.toDecimalString(),
      utilizationPercent: summary.totals.utilizationPercent,
      status: summary.totals.status,
      transactionCount: summary.totals.transactionCount,
      isIsolatedFromMonthlyBudget: true,
    },
    createdAt: summary.createdAt.toISOString(),
    updatedAt: summary.updatedAt.toISOString(),
  };
}
