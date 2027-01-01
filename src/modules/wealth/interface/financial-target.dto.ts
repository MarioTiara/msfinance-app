import { z } from "zod";
import {
  FUNDING_TYPES,
  TARGET_STATUSES,
  type FinancialTargetEntity,
  type FundingType,
  type TargetStatus,
} from "@/modules/wealth/domain/financial-target.entity";
import { computeFinancialTargetProgress } from "@/modules/wealth/domain/financial-target.rules";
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

export const CreateFinancialTargetSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Target name must be at least 2 characters")
    .max(120, "Target name must be at most 120 characters"),
  targetAmount: MoneyValueSchema,
  currentAmount: MoneyValueSchema.optional().default("0.00"),
  monthlyAllocation: MoneyValueSchema.nullable().optional().default(null),
  fundingType: z.enum(FUNDING_TYPES),
  targetDate: DateInputSchema.nullable().optional().default(null),
});

export type CreateFinancialTargetDto = z.infer<
  typeof CreateFinancialTargetSchema
>;

export const UpdateFinancialTargetSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Target name must be at least 2 characters")
      .max(120, "Target name must be at most 120 characters")
      .optional(),
    targetAmount: MoneyValueSchema.optional(),
    currentAmount: MoneyValueSchema.optional(),
    monthlyAllocation: MoneyValueSchema.nullable().optional(),
    fundingType: z.enum(FUNDING_TYPES).optional(),
    targetDate: DateInputSchema.nullable().optional(),
    status: z.enum(TARGET_STATUSES).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.targetAmount !== undefined ||
      data.currentAmount !== undefined ||
      data.monthlyAllocation !== undefined ||
      data.fundingType !== undefined ||
      data.targetDate !== undefined ||
      data.status !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateFinancialTargetDto = z.infer<
  typeof UpdateFinancialTargetSchema
>;

export const ListFinancialTargetsQuerySchema = z.object({
  status: z.enum(TARGET_STATUSES).optional(),
  fundingType: z.enum(FUNDING_TYPES).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export type ListFinancialTargetsQueryDto = z.infer<
  typeof ListFinancialTargetsQuerySchema
>;

export interface FinancialTargetDto {
  id: string;
  householdId: string;
  name: string;
  targetAmount: string;
  currentAmount: string;
  remainingAmount: string;
  completionPercent: number;
  estimatedMonthsToTarget: number | null;
  monthlyAllocation: string | null;
  fundingType: FundingType;
  targetDate: string | null;
  status: TargetStatus;
  createdAt: string;
  updatedAt: string;
}

export function toFinancialTargetDto(
  entity: FinancialTargetEntity,
): FinancialTargetDto {
  const progress = computeFinancialTargetProgress(entity);

  return {
    id: entity.id,
    householdId: entity.householdId,
    name: entity.name,
    targetAmount: entity.targetAmount.toDecimalString(),
    currentAmount: entity.currentAmount.toDecimalString(),
    remainingAmount: progress.remainingAmount.toDecimalString(),
    completionPercent: progress.completionPercent,
    estimatedMonthsToTarget: progress.estimatedMonthsToTarget,
    monthlyAllocation: entity.monthlyAllocation?.toDecimalString() ?? null,
    fundingType: entity.fundingType,
    targetDate: entity.targetDate?.toISOString() ?? null,
    status: entity.status,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}
