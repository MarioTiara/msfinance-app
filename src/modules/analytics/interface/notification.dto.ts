import { z } from "zod";
import {
  NOTIFICATION_TYPES,
  type BillReminderEvaluationResult,
  type CronBillRemindersSummary,
  type CronWeeklyDigestSummary,
  type NotificationEntity,
  type WeeklyDigestRecipientResult,
} from "@/modules/analytics/domain/notification.entity";

const NotificationTypeSchema = z.enum(NOTIFICATION_TYPES);

const OptionalBooleanQuerySchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

const OptionalDateInputSchema = z
  .union([z.string().min(1), z.date()])
  .transform((value, ctx) => {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid ISO date string",
      });
      return z.NEVER;
    }
    return parsed;
  })
  .optional();

export const ListNotificationsQuerySchema = z.object({
  isRead: OptionalBooleanQuerySchema,
  type: NotificationTypeSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListNotificationsQueryDto = z.infer<
  typeof ListNotificationsQuerySchema
>;

export const MarkNotificationReadSchema = z.object({
  isRead: z.boolean().default(true),
});

export type MarkNotificationReadDto = z.infer<typeof MarkNotificationReadSchema>;

export const BulkMarkNotificationsReadSchema = z
  .object({
    markAllRead: z.boolean().optional(),
    notificationIds: z.array(z.string().min(1)).max(200).optional(),
  })
  .refine(
    (data) =>
      data.markAllRead === true ||
      (Array.isArray(data.notificationIds) && data.notificationIds.length > 0),
    {
      message: "Either markAllRead: true or a non-empty notificationIds array is required",
    },
  );

export type BulkMarkNotificationsReadDto = z.infer<
  typeof BulkMarkNotificationsReadSchema
>;

export const CronNotificationRunSchema = z.object({
  asOf: OptionalDateInputSchema,
});

export type CronNotificationRunDto = z.infer<typeof CronNotificationRunSchema>;

export interface NotificationDto {
  id: string;
  householdId: string;
  memberId: string;
  type: NotificationEntity["type"];
  title: string;
  message: string;
  metadata: Record<string, unknown> | null;
  isRead: boolean;
  sentAt: string;
}

export interface BulkMarkNotificationsReadResponseDto {
  updatedCount: number;
  unreadCount: number;
}

export interface BillReminderEvaluationResultDto {
  sourceType: BillReminderEvaluationResult["sourceType"];
  sourceId: string;
  sourceName: string;
  householdId: string;
  memberId: string;
  window: BillReminderEvaluationResult["window"];
  dueDate: string;
  amount: string;
  outcome: BillReminderEvaluationResult["outcome"];
  notificationId: string | null;
  emailDelivered: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronBillRemindersSummaryDto {
  asOf: string;
  evaluatedLoanInstallments: number;
  evaluatedRecurringBills: number;
  remindersCreatedCount: number;
  remindersSkippedCount: number;
  emailsSentCount: number;
  emailsFailedCount: number;
  failedCount: number;
  results: BillReminderEvaluationResultDto[];
}

export interface WeeklyDigestRecipientResultDto {
  householdId: string;
  householdName: string;
  memberId: string;
  email: string;
  weekKey: string;
  outcome: WeeklyDigestRecipientResult["outcome"];
  notificationId: string | null;
  emailDelivered: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronWeeklyDigestSummaryDto {
  asOf: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  householdsEvaluated: number;
  digestsSentCount: number;
  digestsSkippedCount: number;
  emailsFailedCount: number;
  failedCount: number;
  results: WeeklyDigestRecipientResultDto[];
}

export function toNotificationDto(entity: NotificationEntity): NotificationDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    memberId: entity.memberId,
    type: entity.type,
    title: entity.title,
    message: entity.message,
    metadata: entity.metadata,
    isRead: entity.isRead,
    sentAt: entity.sentAt.toISOString(),
  };
}

export function toCronBillRemindersSummaryDto(
  summary: CronBillRemindersSummary,
): CronBillRemindersSummaryDto {
  return {
    asOf: summary.asOf.toISOString(),
    evaluatedLoanInstallments: summary.evaluatedLoanInstallments,
    evaluatedRecurringBills: summary.evaluatedRecurringBills,
    remindersCreatedCount: summary.remindersCreatedCount,
    remindersSkippedCount: summary.remindersSkippedCount,
    emailsSentCount: summary.emailsSentCount,
    emailsFailedCount: summary.emailsFailedCount,
    failedCount: summary.failedCount,
    results: summary.results.map((item) => ({
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      householdId: item.householdId,
      memberId: item.memberId,
      window: item.window,
      dueDate: item.dueDate.toISOString(),
      amount: item.amount.toDecimalString(),
      outcome: item.outcome,
      notificationId: item.notificationId,
      emailDelivered: item.emailDelivered,
      errorCode: item.errorCode,
      errorMessage: item.errorMessage,
    })),
  };
}

export function toCronWeeklyDigestSummaryDto(
  summary: CronWeeklyDigestSummary,
): CronWeeklyDigestSummaryDto {
  return {
    asOf: summary.asOf.toISOString(),
    weekKey: summary.weekKey,
    weekStart: summary.weekStart.toISOString(),
    weekEnd: summary.weekEnd.toISOString(),
    householdsEvaluated: summary.householdsEvaluated,
    digestsSentCount: summary.digestsSentCount,
    digestsSkippedCount: summary.digestsSkippedCount,
    emailsFailedCount: summary.emailsFailedCount,
    failedCount: summary.failedCount,
    results: summary.results.map((item) => ({
      householdId: item.householdId,
      householdName: item.householdName,
      memberId: item.memberId,
      email: item.email,
      weekKey: item.weekKey,
      outcome: item.outcome,
      notificationId: item.notificationId,
      emailDelivered: item.emailDelivered,
      errorCode: item.errorCode,
      errorMessage: item.errorMessage,
    })),
  };
}
