import { z } from "zod";
import {
  RECURRING_FREQUENCIES,
  RECURRING_TRANSACTION_TYPES,
  type ConfirmRecurringRuleResult,
  type CronRecurringRuleExecutionResult,
  type CronRecurringRunSummary,
  type RecurringFrequency,
  type RecurringRuleEntity,
  type RecurringTransactionType,
} from "@/modules/analytics/domain/recurring.entity";
import {
  toTransactionDto,
  type TransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import { Money } from "@/shared/domain/money";

const MoneyInputSchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    try {
      return Money.fromDecimalLike(val);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid monetary amount",
      });
      return z.NEVER;
    }
  });

const DateInputSchema = z.union([z.string(), z.date()]).transform((val, ctx) => {
  const parsed = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(parsed.getTime())) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Must be a valid ISO date/datetime",
    });
    return z.NEVER;
  }
  return parsed;
});

const RecurringTypeSchema = z.enum(RECURRING_TRANSACTION_TYPES);
const RecurringFrequencySchema = z.enum(RECURRING_FREQUENCIES);

export const CreateRecurringRuleSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  type: RecurringTypeSchema,
  amount: MoneyInputSchema,
  categoryId: z.string().trim().min(1).nullable().optional().default(null),
  accountSourceId: z.string().trim().min(1).nullable().optional().default(null),
  accountDestId: z.string().trim().min(1).nullable().optional().default(null),
  frequency: RecurringFrequencySchema,
  nextRunDate: DateInputSchema,
  autoPost: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
  memberId: z.string().trim().min(1).optional(),
  note: z.string().trim().max(500).nullable().optional().default(null),
});

export type CreateRecurringRuleDto = z.infer<typeof CreateRecurringRuleSchema>;

export const UpdateRecurringRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    type: RecurringTypeSchema.optional(),
    amount: MoneyInputSchema.optional(),
    categoryId: z.string().trim().min(1).nullable().optional(),
    accountSourceId: z.string().trim().min(1).nullable().optional(),
    accountDestId: z.string().trim().min(1).nullable().optional(),
    frequency: RecurringFrequencySchema.optional(),
    nextRunDate: DateInputSchema.optional(),
    autoPost: z.boolean().optional(),
    isActive: z.boolean().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    {
      message: "At least one field must be provided for update",
    },
  );

export type UpdateRecurringRuleDto = z.infer<typeof UpdateRecurringRuleSchema>;

export const ListRecurringRulesQuerySchema = z.object({
  isActive: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  autoPost: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  dueOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  frequency: RecurringFrequencySchema.optional(),
  type: RecurringTypeSchema.optional(),
});

export type ListRecurringRulesQueryDto = z.infer<
  typeof ListRecurringRulesQuerySchema
>;

export const ConfirmRecurringRuleSchema = z
  .object({
    amount: MoneyInputSchema.optional(),
    date: DateInputSchema.optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .optional()
  .default({});

export type ConfirmRecurringRuleDto = z.infer<
  typeof ConfirmRecurringRuleSchema
>;

export const CronRecurringRunSchema = z
  .object({
    asOf: DateInputSchema.optional(),
  })
  .optional()
  .default({});

export type CronRecurringRunDto = z.infer<typeof CronRecurringRunSchema>;

export interface RecurringRuleDto {
  id: string;
  householdId: string;
  memberId: string;
  memberName: string;
  name: string;
  type: RecurringTransactionType;
  amount: string;
  categoryId: string | null;
  categoryName: string | null;
  accountSourceId: string | null;
  accountSourceName: string | null;
  accountDestId: string | null;
  accountDestName: string | null;
  frequency: RecurringFrequency;
  nextRunDate: string;
  autoPost: boolean;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConfirmRecurringRuleResponseDto {
  rule: RecurringRuleDto;
  transaction: TransactionDto;
  companionTransactions: TransactionDto[];
  previousRunDate: string;
  nextRunDate: string;
}

export interface CronRecurringRuleExecutionDto {
  ruleId: string;
  householdId: string;
  ruleName: string;
  autoPost: boolean;
  scheduledRunDate: string;
  nextRunDateAfter: string | null;
  outcome: CronRecurringRuleExecutionResult["outcome"];
  transactionId: string | null;
  notificationId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronRecurringRunSummaryDto {
  asOf: string;
  evaluatedCount: number;
  autoPostedCount: number;
  remindersCreatedCount: number;
  remindersSkippedCount: number;
  skippedConcurrentCount: number;
  failedCount: number;
  results: CronRecurringRuleExecutionDto[];
}

export function toRecurringRuleDto(
  entity: RecurringRuleEntity,
): RecurringRuleDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    memberId: entity.memberId,
    memberName: entity.memberName,
    name: entity.name,
    type: entity.type,
    amount: entity.amount.toDecimalString(),
    categoryId: entity.categoryId,
    categoryName: entity.categoryName,
    accountSourceId: entity.accountSourceId,
    accountSourceName: entity.accountSourceName,
    accountDestId: entity.accountDestId,
    accountDestName: entity.accountDestName,
    frequency: entity.frequency,
    nextRunDate: entity.nextRunDate.toISOString(),
    autoPost: entity.autoPost,
    isActive: entity.isActive,
    note: entity.note,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toConfirmRecurringRuleDto(
  result: ConfirmRecurringRuleResult,
): ConfirmRecurringRuleResponseDto {
  return {
    rule: toRecurringRuleDto(result.rule),
    transaction: toTransactionDto(result.transaction),
    companionTransactions: result.companionTransactions.map(toTransactionDto),
    previousRunDate: result.previousRunDate.toISOString(),
    nextRunDate: result.nextRunDate.toISOString(),
  };
}

export function toCronRecurringRunSummaryDto(
  summary: CronRecurringRunSummary,
): CronRecurringRunSummaryDto {
  return {
    asOf: summary.asOf.toISOString(),
    evaluatedCount: summary.evaluatedCount,
    autoPostedCount: summary.autoPostedCount,
    remindersCreatedCount: summary.remindersCreatedCount,
    remindersSkippedCount: summary.remindersSkippedCount,
    skippedConcurrentCount: summary.skippedConcurrentCount,
    failedCount: summary.failedCount,
    results: summary.results.map((item) => ({
      ruleId: item.ruleId,
      householdId: item.householdId,
      ruleName: item.ruleName,
      autoPost: item.autoPost,
      scheduledRunDate: item.scheduledRunDate.toISOString(),
      nextRunDateAfter: item.nextRunDateAfter
        ? item.nextRunDateAfter.toISOString()
        : null,
      outcome: item.outcome,
      transactionId: item.transactionId,
      notificationId: item.notificationId,
      errorCode: item.errorCode,
      errorMessage: item.errorMessage,
    })),
  };
}
