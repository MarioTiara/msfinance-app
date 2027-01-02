import { describe, expect, it, vi } from "vitest";
import { dispatchBudgetAlertEmails } from "@/modules/analytics/application/notification.usecases";
import { RunBillRemindersCronUseCase } from "@/modules/analytics/application/run-bill-reminders-cron.usecase";
import { RunWeeklyDigestCronUseCase } from "@/modules/analytics/application/run-weekly-digest-cron.usecase";
import type { EmailSender } from "@/modules/analytics/domain/email-sender.port";
import type {
  NotificationEntity,
  NotificationRecipient,
  RecurringBillReminderCandidate,
  UnpaidLoanInstallmentReminderCandidate,
  WeeklyDigestHouseholdDataset,
} from "@/modules/analytics/domain/notification.entity";
import type { NotificationRepository } from "@/modules/analytics/domain/notification.repository";
import {
  buildBillReminderIdempotencyKey,
  classifyBillReminderWindow,
  computeBudgetUtilizationPercent,
  computeDaysUntilDue,
  computeWeeklyDigestRange,
  evaluateBudgetThresholdAlert,
  filterBudgetAlertRecipients,
  filterLoanBillReminderRecipients,
  filterRecurringBillReminderRecipients,
  filterWeeklyDigestRecipients,
  getBillReminderQueryBounds,
  selectTopBudgetCategories,
} from "@/modules/analytics/domain/notification.rules";
import { ConsoleEmailSender } from "@/modules/analytics/infrastructure/email-sender.adapter";
import { Money } from "@/shared/domain/money";

function makeRecipient(
  overrides: Partial<NotificationRecipient> & { memberId: string },
): NotificationRecipient {
  return {
    name: `User ${overrides.memberId}`,
    email: `${overrides.memberId}@example.com`,
    role: "MEMBER",
    allowedMenus: ["dashboard", "transactions", "budgets"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeNotificationEntity(
  overrides: Partial<NotificationEntity> & { id: string },
): NotificationEntity {
  return {
    householdId: "hh-1",
    memberId: "owner-1",
    type: "BILL_DUE",
    title: "Test",
    message: "Test message",
    metadata: null,
    isRead: false,
    sentAt: new Date("2026-04-10T00:00:00.000Z"),
    ...overrides,
  };
}

function createMockNotificationRepo(
  overrides?: Partial<NotificationRepository>,
): NotificationRepository {
  let seq = 1;
  return {
    listForMember: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, unreadCount: 0 }),
    findByIdForMember: vi.fn().mockResolvedValue(null),
    countUnreadForMember: vi.fn().mockResolvedValue(0),
    markAsRead: vi.fn().mockResolvedValue(null),
    markManyAsRead: vi.fn().mockResolvedValue(0),
    findByIdempotencyKey: vi.fn().mockResolvedValue(null),
    create: vi.fn(async (householdId, input) =>
      makeNotificationEntity({
        id: `notif-${seq++}`,
        householdId,
        memberId: input.memberId,
        type: input.type,
        title: input.title,
        message: input.message,
        metadata: input.metadata ?? null,
      }),
    ),
    findUnpaidLoanInstallmentsInDateRange: vi.fn().mockResolvedValue([]),
    findActiveRecurringBillsInDateRange: vi.fn().mockResolvedValue([]),
    listHouseholdsForWeeklyDigest: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe("Notification Engine Domain Rules & Use Cases (unit)", () => {
  describe("Over-Budget Alert Thresholds & RBAC Recipient Filtering", () => {
    it("evaluates exact 80% warning and >100% over-budget thresholds without float drift", () => {
      const planned = Money.fromString("1000000.00");

      // Below 80% (79.99%) -> no alert
      expect(
        evaluateBudgetThresholdAlert({
          householdId: "hh-1",
          periodYm: "2026-04",
          categoryId: "cat-groceries",
          categoryName: "Groceries",
          plannedAmount: planned,
          actualAmount: Money.fromString("799900.00"),
        }),
      ).toBeNull();

      // Exact 80% -> BUDGET_WARNING
      const warning80 = evaluateBudgetThresholdAlert({
        householdId: "hh-1",
        periodYm: "2026-04",
        categoryId: "cat-groceries",
        categoryName: "Groceries",
        plannedAmount: planned,
        actualAmount: Money.fromString("800000.00"),
      });
      expect(warning80).not.toBeNull();
      expect(warning80?.type).toBe("BUDGET_WARNING");
      expect(warning80?.utilizationPercent).toBe(80);
      expect(warning80?.remainingAmount.toDecimalString()).toBe("200000.00");
      expect(warning80?.overBudgetAmount).toBeNull();
      expect(warning80?.idempotencyKey).toBe(
        "budget_alert:2026-04:cat-groceries:BUDGET_WARNING",
      );

      // Exact 100% -> still BUDGET_WARNING (not >100%)
      const exact100 = evaluateBudgetThresholdAlert({
        householdId: "hh-1",
        periodYm: "2026-04",
        categoryId: "cat-groceries",
        categoryName: "Groceries",
        plannedAmount: planned,
        actualAmount: Money.fromString("1000000.00"),
      });
      expect(exact100?.type).toBe("BUDGET_WARNING");
      expect(exact100?.utilizationPercent).toBe(100);
      expect(exact100?.remainingAmount.toDecimalString()).toBe("0.00");

      // > 100% (100.01%) -> OVER_BUDGET
      const overJustOneCent = evaluateBudgetThresholdAlert({
        householdId: "hh-1",
        periodYm: "2026-04",
        categoryId: "cat-groceries",
        categoryName: "Groceries",
        plannedAmount: planned,
        actualAmount: Money.fromString("1000000.01"),
      });
      expect(overJustOneCent?.type).toBe("OVER_BUDGET");
      expect(overJustOneCent?.overBudgetAmount?.toDecimalString()).toBe("0.01");
      expect(overJustOneCent?.idempotencyKey).toBe(
        "budget_alert:2026-04:cat-groceries:OVER_BUDGET",
      );

      // 115% -> OVER_BUDGET
      const over115 = evaluateBudgetThresholdAlert({
        householdId: "hh-1",
        periodYm: "2026-04",
        categoryId: "cat-groceries",
        categoryName: "Groceries",
        plannedAmount: planned,
        actualAmount: Money.fromString("1150000.00"),
      });
      expect(over115?.type).toBe("OVER_BUDGET");
      expect(over115?.utilizationPercent).toBe(115);
      expect(over115?.overBudgetAmount?.toDecimalString()).toBe("150000.00");

      // Zero planned or zero actual -> null
      expect(
        evaluateBudgetThresholdAlert({
          householdId: "hh-1",
          periodYm: "2026-04",
          categoryId: "cat-groceries",
          categoryName: "Groceries",
          plannedAmount: Money.zero(),
          actualAmount: Money.fromString("50000.00"),
        }),
      ).toBeNull();
      expect(computeBudgetUtilizationPercent(Money.zero(), Money.zero())).toBeNull();
    });

    it("filters budget alert recipients respecting role, allowedMenus, and category restriction", () => {
      const owner = makeRecipient({
        memberId: "owner-1",
        role: "OWNER",
        allowedMenus: [],
      });
      const spouse = makeRecipient({
        memberId: "spouse-1",
        role: "MEMBER",
        allowedMenus: ["budgets"],
      });
      const childAllowed = makeRecipient({
        memberId: "child-allowed",
        role: "MEMBER",
        allowedMenus: ["transactions"],
        isCategoryRestricted: true,
        allowedCategoryIds: ["cat-snacks"],
      });
      const childRestricted = makeRecipient({
        memberId: "child-restricted",
        role: "MEMBER",
        allowedMenus: ["budgets", "transactions"],
        isCategoryRestricted: true,
        allowedCategoryIds: ["cat-other"],
      });
      const noAccessMember = makeRecipient({
        memberId: "wealth-only",
        role: "MEMBER",
        allowedMenus: ["wealth"],
      });

      const eligible = filterBudgetAlertRecipients(
        [owner, spouse, childAllowed, childRestricted, noAccessMember],
        "cat-snacks",
      );

      expect(eligible.map((r) => r.memberId)).toEqual([
        "owner-1",
        "spouse-1",
        "child-allowed",
      ]);
    });
  });

  describe("Bill Due Reminder Windows (D-3 and D-1)", () => {
    it("classifies D-3 and D-1 windows accurately and excludes D-4, D-2, D-0, and overdue", () => {
      const asOf = new Date("2026-04-10T14:30:00.000Z");

      expect(
        computeDaysUntilDue(asOf, new Date("2026-04-13T00:00:00.000Z")),
      ).toBe(3);
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-13T23:00:00.000Z")),
      ).toBe("D_3");
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-11T01:00:00.000Z")),
      ).toBe("D_1");

      // Excluded days
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-14T00:00:00.000Z")),
      ).toBeNull(); // D-4
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-12T12:00:00.000Z")),
      ).toBeNull(); // D-2
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-10T23:59:59.000Z")),
      ).toBeNull(); // D-0
      expect(
        classifyBillReminderWindow(asOf, new Date("2026-04-09T12:00:00.000Z")),
      ).toBeNull(); // Overdue

      const bounds = getBillReminderQueryBounds(asOf);
      expect(bounds.startInclusive.toISOString()).toBe(
        "2026-04-11T00:00:00.000Z",
      );
      expect(bounds.endInclusive.toISOString()).toBe(
        "2026-04-13T23:59:59.999Z",
      );

      expect(
        buildBillReminderIdempotencyKey(
          "LOAN_INSTALLMENT",
          "inst-1",
          new Date("2026-04-13T00:00:00.000Z"),
          "D_3",
        ),
      ).toBe("bill_due:LOAN_INSTALLMENT:inst-1:2026-04-13:D_3");
    });

    it("executes RunBillRemindersCronUseCase idempotently for D-3/D-1 bills and handles email failures", async () => {
      const asOf = new Date("2026-04-10T08:00:00.000Z");
      const owner = makeRecipient({ memberId: "owner-1", role: "OWNER" });
      const debtMember = makeRecipient({
        memberId: "spouse-1",
        allowedMenus: ["debt"],
      });
      const noDebtMember = makeRecipient({
        memberId: "child-1",
        allowedMenus: ["transactions"],
      });

      expect(
        filterLoanBillReminderRecipients([owner, debtMember, noDebtMember]).map(
          (r) => r.memberId,
        ),
      ).toEqual(["owner-1", "spouse-1"]);
      expect(
        filterRecurringBillReminderRecipients(
          [owner, debtMember, noDebtMember],
          "child-1",
        ).map((r) => r.memberId),
      ).toEqual(["owner-1", "child-1"]);

      const loanCandidates: UnpaidLoanInstallmentReminderCandidate[] = [
        {
          installmentId: "inst-d3",
          loanId: "loan-1",
          loanName: "Car Loan",
          installmentNo: 2,
          tenorMonth: 24,
          householdId: "hh-1",
          householdName: "Pratama Family",
          baseCurrency: "IDR",
          dueDate: new Date("2026-04-13T00:00:00.000Z"),
          totalAmount: Money.fromString("3500000.00"),
          categoryId: "cat-loan",
          recipients: [owner, debtMember, noDebtMember],
        },
        {
          // D-2 should be skipped completely
          installmentId: "inst-d2",
          loanId: "loan-1",
          loanName: "Car Loan",
          installmentNo: 3,
          tenorMonth: 24,
          householdId: "hh-1",
          householdName: "Pratama Family",
          baseCurrency: "IDR",
          dueDate: new Date("2026-04-12T00:00:00.000Z"),
          totalAmount: Money.fromString("3500000.00"),
          categoryId: "cat-loan",
          recipients: [owner],
        },
      ];

      const recurringCandidates: RecurringBillReminderCandidate[] = [
        {
          ruleId: "rec-d1",
          ruleName: "Internet Bill",
          householdId: "hh-1",
          householdName: "Pratama Family",
          baseCurrency: "IDR",
          memberId: "child-1",
          nextRunDate: new Date("2026-04-11T00:00:00.000Z"),
          amount: Money.fromString("450000.00"),
          categoryId: "cat-util",
          autoPost: false,
          recipients: [owner, debtMember, noDebtMember],
        },
      ];

      const createdKeys = new Map<string, NotificationEntity>();
      const repo = createMockNotificationRepo({
        findUnpaidLoanInstallmentsInDateRange: vi
          .fn()
          .mockResolvedValue(loanCandidates),
        findActiveRecurringBillsInDateRange: vi
          .fn()
          .mockResolvedValue(recurringCandidates),
        findByIdempotencyKey: vi.fn(async (_hh, memberId, _type, key) => {
          return createdKeys.get(`${memberId}:${key}`) ?? null;
        }),
        create: vi.fn(async (householdId, input) => {
          const entity = makeNotificationEntity({
            id: `notif-${createdKeys.size + 1}`,
            householdId,
            memberId: input.memberId,
            type: input.type,
            title: input.title,
            message: input.message,
            metadata: input.metadata ?? null,
          });
          const key = String(input.metadata?.idempotencyKey ?? "");
          createdKeys.set(`${input.memberId}:${key}`, entity);
          return entity;
        }),
      });

      const sender = new ConsoleEmailSender(false);
      const useCase = new RunBillRemindersCronUseCase(repo, sender);

      // First run: 2 recipients for D-3 loan + 2 recipients for D-1 recurring = 4 created
      const run1 = await useCase.execute(asOf);
      expect(run1.remindersCreatedCount).toBe(4);
      expect(run1.remindersSkippedCount).toBe(0);
      expect(run1.emailsSentCount).toBe(4);
      expect(run1.emailsFailedCount).toBe(0);
      expect(sender.sentMessages).toHaveLength(4);
      expect(run1.results.every((r) => r.sourceId !== "inst-d2")).toBe(true);

      // Second run (same asOf): 100% idempotent, zero new emails
      const run2 = await useCase.execute(asOf);
      expect(run2.remindersCreatedCount).toBe(0);
      expect(run2.remindersSkippedCount).toBe(4);
      expect(run2.emailsSentCount).toBe(0);
      expect(sender.sentMessages).toHaveLength(4);

      // Email delivery failure is recorded cleanly without failing notification creation
      const failingSender: EmailSender = {
        send: vi.fn().mockResolvedValue({
          delivered: false,
          provider: "resend",
          messageId: null,
          error: "SMTP timeout",
        }),
      };
      const repoFresh = createMockNotificationRepo({
        findUnpaidLoanInstallmentsInDateRange: vi
          .fn()
          .mockResolvedValue([loanCandidates[0]]),
      });
      const failedEmailRun = await new RunBillRemindersCronUseCase(
        repoFresh,
        failingSender,
      ).execute(asOf);
      expect(failedEmailRun.remindersCreatedCount).toBe(2);
      expect(failedEmailRun.emailsSentCount).toBe(0);
      expect(failedEmailRun.emailsFailedCount).toBe(2);
      expect(failedEmailRun.results[0]?.outcome).toBe("EMAIL_FAILED");
    });
  });

  describe("Weekly Financial Digest Rules & Cron Execution", () => {
    it("computes ISO week range, top budget categories, and recipient filtering", () => {
      // Sunday 2026-04-12 -> ISO Week 2026-W15 (Mon 2026-04-06 to Sun 2026-04-12)
      const range = computeWeeklyDigestRange(
        new Date("2026-04-12T10:00:00.000Z"),
      );
      expect(range.weekKey).toBe("2026-W15");
      expect(range.periodYm).toBe("2026-04");
      expect(range.weekStart.toISOString()).toBe("2026-04-06T00:00:00.000Z");
      expect(range.weekEnd.toISOString()).toBe("2026-04-12T23:59:59.999Z");
      expect(range.upcomingEnd.toISOString()).toBe("2026-04-19T23:59:59.999Z");

      const top = selectTopBudgetCategories(
        [
          {
            categoryId: "c1",
            categoryName: "Utilities",
            plannedAmount: Money.fromString("500000.00"),
            actualAmount: Money.fromString("250000.00"),
            remainingAmount: Money.fromString("250000.00"),
            utilizationPercent: 50,
          },
          {
            categoryId: "c2",
            categoryName: "Dining",
            plannedAmount: Money.fromString("1000000.00"),
            actualAmount: Money.fromString("1100000.00"),
            remainingAmount: Money.fromString("-100000.00"),
            utilizationPercent: 110,
          },
          {
            categoryId: "c3",
            categoryName: "Groceries",
            plannedAmount: Money.fromString("2000000.00"),
            actualAmount: Money.fromString("1700000.00"),
            remainingAmount: Money.fromString("300000.00"),
            utilizationPercent: 85,
          },
        ],
        2,
      );
      expect(top.map((c) => c.categoryName)).toEqual(["Dining", "Groceries"]);

      const owner = makeRecipient({ memberId: "owner", role: "OWNER" });
      const spouse = makeRecipient({
        memberId: "spouse",
        allowedMenus: ["dashboard"],
        isCategoryRestricted: false,
      });
      const restrictedChild = makeRecipient({
        memberId: "child",
        allowedMenus: ["dashboard", "analytics"],
        isCategoryRestricted: true,
        allowedCategoryIds: ["c1"],
      });

      expect(
        filterWeeklyDigestRecipients([owner, spouse, restrictedChild]).map(
          (r) => r.memberId,
        ),
      ).toEqual(["owner", "spouse"]);
    });

    it("executes RunWeeklyDigestCronUseCase idempotently and composes summary email", async () => {
      const asOf = new Date("2026-04-12T12:00:00.000Z");
      const range = computeWeeklyDigestRange(asOf);
      const owner = makeRecipient({ memberId: "owner-1", role: "OWNER" });

      const dataset: WeeklyDigestHouseholdDataset = {
        householdId: "hh-1",
        householdName: "Pratama Family",
        baseCurrency: "IDR",
        weekStart: range.weekStart,
        weekEnd: range.weekEnd,
        weekKey: range.weekKey,
        periodYm: range.periodYm,
        recipients: [owner],
        weeklySpent: Money.fromString("1250000.00"),
        weeklyIncome: Money.fromString("5000000.00"),
        weeklyTransactionCount: 6,
        budgetCategories: [
          {
            categoryId: "cat-1",
            categoryName: "Groceries",
            plannedAmount: Money.fromString("2000000.00"),
            actualAmount: Money.fromString("1600000.00"),
            remainingAmount: Money.fromString("400000.00"),
            utilizationPercent: 80,
          },
        ],
        upcomingBills: [
          {
            sourceType: "LOAN_INSTALLMENT",
            sourceId: "inst-1",
            name: "Car Loan (#1/12)",
            dueDate: new Date("2026-04-15T00:00:00.000Z"),
            amount: Money.fromString("2500000.00"),
            daysUntilDue: 3,
          },
        ],
      };

      const sentKeys = new Map<string, NotificationEntity>();
      const repo = createMockNotificationRepo({
        listHouseholdsForWeeklyDigest: vi.fn().mockResolvedValue([dataset]),
        findByIdempotencyKey: vi.fn(
          async (_hh, memberId, _type, key) =>
            sentKeys.get(`${memberId}:${key}`) ?? null,
        ),
        create: vi.fn(async (householdId, input) => {
          const entity = makeNotificationEntity({
            id: `digest-${sentKeys.size + 1}`,
            householdId,
            memberId: input.memberId,
            type: input.type,
            title: input.title,
            message: input.message,
            metadata: input.metadata ?? null,
          });
          sentKeys.set(
            `${input.memberId}:${String(input.metadata?.idempotencyKey ?? "")}`,
            entity,
          );
          return entity;
        }),
      });

      const sender = new ConsoleEmailSender(false);
      const useCase = new RunWeeklyDigestCronUseCase(repo, sender);

      const firstRun = await useCase.execute(asOf);
      expect(firstRun.weekKey).toBe("2026-W15");
      expect(firstRun.digestsSentCount).toBe(1);
      expect(firstRun.digestsSkippedCount).toBe(0);
      expect(sender.sentMessages).toHaveLength(1);
      expect(sender.sentMessages[0]?.to).toBe("owner-1@example.com");
      expect(sender.sentMessages[0]?.text).toContain("1250000.00");
      expect(sender.sentMessages[0]?.text).toContain("Groceries");
      expect(sender.sentMessages[0]?.text).toContain("Car Loan (#1/12)");

      // Second run in same week skips duplicate
      const secondRun = await useCase.execute(asOf);
      expect(secondRun.digestsSentCount).toBe(0);
      expect(secondRun.digestsSkippedCount).toBe(1);
      expect(sender.sentMessages).toHaveLength(1);
    });

    it("dispatchBudgetAlertEmails never throws when email adapter throws", async () => {
      const throwingSender: EmailSender = {
        send: vi.fn().mockRejectedValue(new Error("Network down")),
      };

      await expect(
        dispatchBudgetAlertEmails(throwingSender, [
          {
            notification: makeNotificationEntity({
              id: "n-1",
              type: "OVER_BUDGET",
              title: "Over budget: Groceries",
              message: "Exceeded budget",
            }),
            recipientEmail: "owner@example.com",
            recipientName: "Owner",
          },
        ]),
      ).resolves.toBeUndefined();
      expect(throwingSender.send).toHaveBeenCalledTimes(1);
    });
  });
});
