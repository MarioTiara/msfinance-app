import type {
  CronRecurringRuleExecutionResult,
  CronRecurringRunSummary,
} from "@/modules/analytics/domain/recurring.entity";
import type { RecurringRuleRepository } from "@/modules/analytics/domain/recurring.repository";
import {
  advanceNextRunDate,
  buildRecurringOccurrenceKey,
} from "@/modules/analytics/domain/recurring.rules";
import {
  toCronRecurringRunSummaryDto,
  type CronRecurringRunSummaryDto,
} from "@/modules/analytics/interface/recurring.dto";
import { AppError } from "@/shared/domain/errors";
import { postRecurringTransactionInUow } from "./recurring-rule.usecases";

/**
 * Idempotent cron runner for due recurring rules (`POST /api/v1/cron/recurring`):
 * - `autoPost = true`: atomically claims `nextRunDate`, advances it by one frequency
 *   interval, and posts the ledger transaction inside a single `prisma.$transaction`.
 * - `autoPost = false` (confirm-first): idempotently emits a single `RECURRING_REMINDER`
 *   notification per `(ruleId, scheduledRunDate)` and leaves `nextRunDate` pending until
 *   the user confirms via `POST /api/v1/recurring-rules/[id]/confirm`.
 * - Each rule executes in its own isolated household transaction so one failure never
 *   blocks or corrupts other households.
 */
export class RunRecurringCronUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(asOf: Date = new Date()): Promise<CronRecurringRunSummaryDto> {
    const dueRules = await this.repository.listDueActiveRules(asOf);

    const summary: CronRecurringRunSummary = {
      asOf,
      evaluatedCount: dueRules.length,
      autoPostedCount: 0,
      remindersCreatedCount: 0,
      remindersSkippedCount: 0,
      skippedConcurrentCount: 0,
      failedCount: 0,
      results: [],
    };

    for (const rule of dueRules) {
      const scheduledRunDate = rule.nextRunDate;
      const occurrenceKey = buildRecurringOccurrenceKey(
        rule.id,
        scheduledRunDate,
      );

      try {
        const result = await this.repository.runInTransaction<CronRecurringRuleExecutionResult>(
          async (uow) => {
            if (!rule.autoPost) {
              const existingReminder = await uow.findExistingReminderNotification(
                rule.householdId,
                rule.memberId,
                occurrenceKey,
              );

              if (existingReminder) {
                return {
                  ruleId: rule.id,
                  householdId: rule.householdId,
                  ruleName: rule.name,
                  autoPost: false,
                  scheduledRunDate,
                  nextRunDateAfter: scheduledRunDate,
                  outcome: "REMINDER_ALREADY_SENT",
                  transactionId: null,
                  notificationId: existingReminder.id,
                  errorCode: null,
                  errorMessage: null,
                };
              }

              const createdNotification = await uow.createReminderNotification(
                rule.householdId,
                {
                  memberId: rule.memberId,
                  title: `Confirm recurring transaction: ${rule.name}`,
                  message: `Scheduled ${rule.type} "${rule.name}" (${rule.amount.toDecimalString()}) is due on ${scheduledRunDate.toISOString().slice(0, 10)}. Confirm to record it.`,
                  metadata: {
                    idempotencyKey: occurrenceKey,
                    recurringRuleId: rule.id,
                    scheduledRunDate: scheduledRunDate.toISOString(),
                    type: rule.type,
                    amount: rule.amount.toDecimalString(),
                    name: rule.name,
                  },
                },
              );

              return {
                ruleId: rule.id,
                householdId: rule.householdId,
                ruleName: rule.name,
                autoPost: false,
                scheduledRunDate,
                nextRunDateAfter: scheduledRunDate,
                outcome: "REMINDER_CREATED",
                transactionId: null,
                notificationId: createdNotification.id,
                errorCode: null,
                errorMessage: null,
              };
            }

            // autoPost === true: optimistic atomic claim on nextRunDate
            const nextRunDateAfter = advanceNextRunDate(
              scheduledRunDate,
              rule.frequency,
            );
            const claimed = await uow.claimRuleOccurrence(
              rule.householdId,
              rule.id,
              scheduledRunDate,
              nextRunDateAfter,
            );

            if (!claimed) {
              return {
                ruleId: rule.id,
                householdId: rule.householdId,
                ruleName: rule.name,
                autoPost: true,
                scheduledRunDate,
                nextRunDateAfter: null,
                outcome: "SKIPPED_ALREADY_PROCESSED",
                transactionId: null,
                notificationId: null,
                errorCode: null,
                errorMessage: null,
              };
            }

            const posted = await postRecurringTransactionInUow(uow, rule, {
              actorMemberId: rule.memberId,
              txDate: scheduledRunDate,
            });

            await uow.markReminderNotificationsRead(
              rule.householdId,
              occurrenceKey,
            );

            return {
              ruleId: rule.id,
              householdId: rule.householdId,
              ruleName: rule.name,
              autoPost: true,
              scheduledRunDate,
              nextRunDateAfter,
              outcome: "AUTO_POSTED",
              transactionId: posted.transaction.id,
              notificationId: null,
              errorCode: null,
              errorMessage: null,
            };
          },
        );

        summary.results.push(result);
        switch (result.outcome) {
          case "AUTO_POSTED":
            summary.autoPostedCount += 1;
            break;
          case "REMINDER_CREATED":
            summary.remindersCreatedCount += 1;
            break;
          case "REMINDER_ALREADY_SENT":
            summary.remindersSkippedCount += 1;
            break;
          case "SKIPPED_ALREADY_PROCESSED":
            summary.skippedConcurrentCount += 1;
            break;
        }
      } catch (error) {
        const errorCode =
          error instanceof AppError ? error.code : "RECURRING_EXECUTION_ERROR";
        const errorMessage =
          error instanceof Error
            ? error.message
            : "Unknown recurring execution error";

        summary.failedCount += 1;
        summary.results.push({
          ruleId: rule.id,
          householdId: rule.householdId,
          ruleName: rule.name,
          autoPost: rule.autoPost,
          scheduledRunDate,
          nextRunDateAfter: scheduledRunDate,
          outcome: "FAILED",
          transactionId: null,
          notificationId: null,
          errorCode,
          errorMessage,
        });
      }
    }

    return toCronRecurringRunSummaryDto(summary);
  }
}
