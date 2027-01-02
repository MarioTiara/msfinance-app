import type { EmailSender } from "@/modules/analytics/domain/email-sender.port";
import type {
  CronWeeklyDigestSummary,
  WeeklyDigestRecipientResult,
} from "@/modules/analytics/domain/notification.entity";
import type { NotificationRepository } from "@/modules/analytics/domain/notification.repository";
import {
  composeWeeklyDigestNotificationAndEmail,
  computeWeeklyDigestRange,
  filterWeeklyDigestRecipients,
} from "@/modules/analytics/domain/notification.rules";
import {
  toCronWeeklyDigestSummaryDto,
  type CronWeeklyDigestSummaryDto,
} from "@/modules/analytics/interface/notification.dto";
import { AppError } from "@/shared/domain/errors";

/**
 * Idempotent secured cron runner for `POST /api/v1/cron/weekly-digest`:
 * - Aggregates week-to-date spending, top remaining budgets, and upcoming 7-day
 *   bills per household.
 * - Filters recipients so category-restricted members never receive full
 *   household totals.
 * - Deduplicates via ISO week key (`weekly_digest:${householdId}:${memberId}:${weekKey}`).
 * - Creates an in-app `WEEKLY_DIGEST` notification and sends a weekly summary email.
 */
export class RunWeeklyDigestCronUseCase {
  constructor(
    private readonly repository: NotificationRepository,
    private readonly emailSender: EmailSender,
  ) {}

  public async execute(
    asOf: Date = new Date(),
  ): Promise<CronWeeklyDigestSummaryDto> {
    const range = computeWeeklyDigestRange(asOf);
    const datasets = await this.repository.listHouseholdsForWeeklyDigest({
      asOf,
      weekStart: range.weekStart,
      weekEnd: range.weekEnd,
      weekKey: range.weekKey,
      periodYm: range.periodYm,
      upcomingEnd: range.upcomingEnd,
    });

    const summary: CronWeeklyDigestSummary = {
      asOf,
      weekKey: range.weekKey,
      weekStart: range.weekStart,
      weekEnd: range.weekEnd,
      householdsEvaluated: datasets.length,
      digestsSentCount: 0,
      digestsSkippedCount: 0,
      emailsFailedCount: 0,
      failedCount: 0,
      results: [],
    };

    for (const dataset of datasets) {
      const recipients = filterWeeklyDigestRecipients(dataset.recipients);

      for (const recipient of recipients) {
        const composed = composeWeeklyDigestNotificationAndEmail({
          dataset,
          recipient,
        });

        let result: WeeklyDigestRecipientResult;
        try {
          const existing = await this.repository.findByIdempotencyKey(
            dataset.householdId,
            recipient.memberId,
            "WEEKLY_DIGEST",
            composed.idempotencyKey,
          );

          if (existing) {
            result = {
              householdId: dataset.householdId,
              householdName: dataset.householdName,
              memberId: recipient.memberId,
              email: recipient.email,
              weekKey: dataset.weekKey,
              outcome: "ALREADY_SENT",
              notificationId: existing.id,
              emailDelivered: false,
              errorCode: null,
              errorMessage: null,
            };
          } else {
            const created = await this.repository.create(dataset.householdId, {
              memberId: recipient.memberId,
              type: "WEEKLY_DIGEST",
              title: composed.title,
              message: composed.message,
              metadata: composed.metadata,
            });

            const emailResult = await this.emailSender.send(composed.email);

            result = {
              householdId: dataset.householdId,
              householdName: dataset.householdName,
              memberId: recipient.memberId,
              email: recipient.email,
              weekKey: dataset.weekKey,
              outcome: emailResult.delivered ? "SENT" : "EMAIL_FAILED",
              notificationId: created.id,
              emailDelivered: emailResult.delivered,
              errorCode: emailResult.delivered ? null : "EMAIL_DELIVERY_FAILED",
              errorMessage: emailResult.delivered
                ? null
                : (emailResult.error ?? "Email delivery failed"),
            };
          }
        } catch (error) {
          result = {
            householdId: dataset.householdId,
            householdName: dataset.householdName,
            memberId: recipient.memberId,
            email: recipient.email,
            weekKey: dataset.weekKey,
            outcome: "FAILED",
            notificationId: null,
            emailDelivered: false,
            errorCode:
              error instanceof AppError ? error.code : "WEEKLY_DIGEST_ERROR",
            errorMessage:
              error instanceof Error
                ? error.message
                : "Unknown weekly digest error",
          };
        }

        summary.results.push(result);
        switch (result.outcome) {
          case "SENT":
            summary.digestsSentCount += 1;
            break;
          case "EMAIL_FAILED":
            summary.emailsFailedCount += 1;
            break;
          case "ALREADY_SENT":
            summary.digestsSkippedCount += 1;
            break;
          case "FAILED":
            summary.failedCount += 1;
            break;
        }
      }
    }

    return toCronWeeklyDigestSummaryDto(summary);
  }
}
