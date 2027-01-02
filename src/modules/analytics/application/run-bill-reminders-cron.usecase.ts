import type { EmailSender } from "@/modules/analytics/domain/email-sender.port";
import type {
  BillReminderEvaluationResult,
  CronBillRemindersSummary,
} from "@/modules/analytics/domain/notification.entity";
import type { NotificationRepository } from "@/modules/analytics/domain/notification.repository";
import {
  classifyBillReminderWindow,
  composeBillDueNotificationAndEmail,
  filterLoanBillReminderRecipients,
  filterRecurringBillReminderRecipients,
  getBillReminderQueryBounds,
} from "@/modules/analytics/domain/notification.rules";
import {
  toCronBillRemindersSummaryDto,
  type CronBillRemindersSummaryDto,
} from "@/modules/analytics/interface/notification.dto";
import { AppError } from "@/shared/domain/errors";

/**
 * Idempotent secured cron runner for `POST /api/v1/cron/bill-reminders`:
 * - Scans unpaid `loan_installments` (on ACTIVE loans) and active recurring
 *   `EXPENSE` bills whose due dates fall exactly on D-3 (3 days before) or
 *   D-1 (1 day before) relative to `asOf` (UTC calendar days).
 * - Deduplicates via deterministic `idempotencyKey` per
 *   `(sourceType, sourceId, dueDate, window, memberId)`.
 * - Creates an in-app `BILL_DUE` notification and dispatches an email via `EmailSender`.
 */
export class RunBillRemindersCronUseCase {
  constructor(
    private readonly repository: NotificationRepository,
    private readonly emailSender: EmailSender,
  ) {}

  public async execute(
    asOf: Date = new Date(),
  ): Promise<CronBillRemindersSummaryDto> {
    const { startInclusive, endInclusive } = getBillReminderQueryBounds(asOf);

    const [loanCandidates, recurringCandidates] = await Promise.all([
      this.repository.findUnpaidLoanInstallmentsInDateRange(
        startInclusive,
        endInclusive,
      ),
      this.repository.findActiveRecurringBillsInDateRange(
        startInclusive,
        endInclusive,
      ),
    ]);

    const summary: CronBillRemindersSummary = {
      asOf,
      evaluatedLoanInstallments: loanCandidates.length,
      evaluatedRecurringBills: recurringCandidates.length,
      remindersCreatedCount: 0,
      remindersSkippedCount: 0,
      emailsSentCount: 0,
      emailsFailedCount: 0,
      failedCount: 0,
      results: [],
    };

    // 1. Unpaid Loan Installments (D-3 and D-1)
    for (const candidate of loanCandidates) {
      const window = classifyBillReminderWindow(asOf, candidate.dueDate);
      if (!window) {
        continue;
      }

      const sourceName = `${candidate.loanName} (#${candidate.installmentNo}/${candidate.tenorMonth})`;
      const recipients = filterLoanBillReminderRecipients(candidate.recipients);

      for (const recipient of recipients) {
        const result = await this.deliverSingleReminder({
          sourceType: "LOAN_INSTALLMENT",
          sourceId: candidate.installmentId,
          sourceName,
          householdId: candidate.householdId,
          householdName: candidate.householdName,
          baseCurrency: candidate.baseCurrency,
          dueDate: candidate.dueDate,
          amount: candidate.totalAmount,
          window,
          recipient,
          extraMetadata: {
            loanId: candidate.loanId,
            installmentId: candidate.installmentId,
            installmentNo: candidate.installmentNo,
            tenorMonth: candidate.tenorMonth,
          },
        });

        this.recordOutcome(summary, result);
      }
    }

    // 2. Active Recurring Expense Bills (D-3 and D-1)
    for (const candidate of recurringCandidates) {
      const window = classifyBillReminderWindow(asOf, candidate.nextRunDate);
      if (!window) {
        continue;
      }

      const recipients = filterRecurringBillReminderRecipients(
        candidate.recipients,
        candidate.memberId,
      );

      for (const recipient of recipients) {
        const result = await this.deliverSingleReminder({
          sourceType: "RECURRING_BILL",
          sourceId: candidate.ruleId,
          sourceName: candidate.ruleName,
          householdId: candidate.householdId,
          householdName: candidate.householdName,
          baseCurrency: candidate.baseCurrency,
          dueDate: candidate.nextRunDate,
          amount: candidate.amount,
          window,
          recipient,
          extraMetadata: {
            recurringRuleId: candidate.ruleId,
            autoPost: candidate.autoPost,
            categoryId: candidate.categoryId,
          },
        });

        this.recordOutcome(summary, result);
      }
    }

    return toCronBillRemindersSummaryDto(summary);
  }

  private async deliverSingleReminder(
    params: Parameters<typeof composeBillDueNotificationAndEmail>[0] & {
      householdId: string;
    },
  ): Promise<BillReminderEvaluationResult> {
    const composed = composeBillDueNotificationAndEmail(params);

    try {
      const existing = await this.repository.findByIdempotencyKey(
        params.householdId,
        params.recipient.memberId,
        "BILL_DUE",
        composed.idempotencyKey,
      );

      if (existing) {
        return {
          sourceType: params.sourceType,
          sourceId: params.sourceId,
          sourceName: params.sourceName,
          householdId: params.householdId,
          memberId: params.recipient.memberId,
          window: params.window,
          dueDate: params.dueDate,
          amount: params.amount,
          outcome: "ALREADY_SENT",
          notificationId: existing.id,
          emailDelivered: false,
          errorCode: null,
          errorMessage: null,
        };
      }

      const created = await this.repository.create(params.householdId, {
        memberId: params.recipient.memberId,
        type: "BILL_DUE",
        title: composed.title,
        message: composed.message,
        metadata: composed.metadata,
      });

      const emailResult = await this.emailSender.send(composed.email);

      return {
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        sourceName: params.sourceName,
        householdId: params.householdId,
        memberId: params.recipient.memberId,
        window: params.window,
        dueDate: params.dueDate,
        amount: params.amount,
        outcome: emailResult.delivered ? "CREATED" : "EMAIL_FAILED",
        notificationId: created.id,
        emailDelivered: emailResult.delivered,
        errorCode: emailResult.delivered ? null : "EMAIL_DELIVERY_FAILED",
        errorMessage: emailResult.delivered
          ? null
          : (emailResult.error ?? "Email delivery failed"),
      };
    } catch (error) {
      return {
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        sourceName: params.sourceName,
        householdId: params.householdId,
        memberId: params.recipient.memberId,
        window: params.window,
        dueDate: params.dueDate,
        amount: params.amount,
        outcome: "FAILED",
        notificationId: null,
        emailDelivered: false,
        errorCode:
          error instanceof AppError ? error.code : "BILL_REMINDER_ERROR",
        errorMessage:
          error instanceof Error ? error.message : "Unknown bill reminder error",
      };
    }
  }

  private recordOutcome(
    summary: CronBillRemindersSummary,
    result: BillReminderEvaluationResult,
  ): void {
    summary.results.push(result);
    switch (result.outcome) {
      case "CREATED":
        summary.remindersCreatedCount += 1;
        if (result.emailDelivered) {
          summary.emailsSentCount += 1;
        }
        break;
      case "EMAIL_FAILED":
        summary.remindersCreatedCount += 1;
        summary.emailsFailedCount += 1;
        break;
      case "ALREADY_SENT":
        summary.remindersSkippedCount += 1;
        break;
      case "FAILED":
        summary.failedCount += 1;
        break;
    }
  }
}
