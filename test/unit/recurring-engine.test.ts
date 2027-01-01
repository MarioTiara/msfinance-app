import { afterEach, describe, expect, it, vi } from "vitest";
import { RunRecurringCronUseCase } from "@/modules/analytics/application/run-recurring-cron.usecase";
import type { RecurringRuleEntity } from "@/modules/analytics/domain/recurring.entity";
import type {
  RecurringExecutionUnitOfWork,
  RecurringRuleRepository,
} from "@/modules/analytics/domain/recurring.repository";
import {
  advanceNextRunDate,
  buildRecurringOccurrenceKey,
  isRecurringRuleDue,
  validateRecurringRuleInput,
} from "@/modules/analytics/domain/recurring.rules";
import { requireCronSecret } from "@/shared/auth/cron";
import {
  AppError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

const NOW = new Date("2026-04-01T00:00:00.000Z");

function makeRule(
  overrides?: Partial<Omit<RecurringRuleEntity, "amount">> & {
    amount?: string;
  },
): RecurringRuleEntity {
  const { amount, ...rest } = overrides ?? {};
  return {
    id: "rule-1",
    householdId: "hh-1",
    memberId: "mem-1",
    memberName: "Mario",
    name: "Monthly Salary",
    type: "INCOME",
    amount: Money.fromString(amount ?? "15000000.00"),
    categoryId: "cat-salary",
    categoryName: "Salary",
    accountSourceId: null,
    accountSourceName: null,
    accountDestId: "acc-bank",
    accountDestName: "BRI",
    frequency: "MONTHLY",
    nextRunDate: NOW,
    autoPost: true,
    isActive: true,
    note: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...rest,
  };
}

describe("Recurring Transactions Engine & Cron Security (unit)", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("advances nextRunDate accurately for WEEKLY, MONTHLY (including end-of-month clamping), and YEARLY (leap-year safe)", () => {
    // WEEKLY
    expect(
      advanceNextRunDate(
        new Date("2026-04-28T09:30:00.000Z"),
        "WEEKLY",
      ).toISOString(),
    ).toBe("2026-05-05T09:30:00.000Z");

    // MONTHLY standard + year rollover
    expect(
      advanceNextRunDate(
        new Date("2026-12-15T00:00:00.000Z"),
        "MONTHLY",
      ).toISOString(),
    ).toBe("2027-01-15T00:00:00.000Z");

    // MONTHLY end-of-month clamping (non-leap & leap February)
    expect(
      advanceNextRunDate(
        new Date("2026-01-31T08:00:00.000Z"),
        "MONTHLY",
      ).toISOString(),
    ).toBe("2026-02-28T08:00:00.000Z");
    expect(
      advanceNextRunDate(
        new Date("2024-01-31T08:00:00.000Z"),
        "MONTHLY",
      ).toISOString(),
    ).toBe("2024-02-29T08:00:00.000Z");

    // YEARLY standard + leap day clamping
    expect(
      advanceNextRunDate(
        new Date("2026-06-01T00:00:00.000Z"),
        "YEARLY",
      ).toISOString(),
    ).toBe("2027-06-01T00:00:00.000Z");
    expect(
      advanceNextRunDate(
        new Date("2024-02-29T00:00:00.000Z"),
        "YEARLY",
      ).toISOString(),
    ).toBe("2025-02-28T00:00:00.000Z");
  });

  it("evaluates due status, builds deterministic occurrence keys, and validates recurring rule constraints", () => {
    expect(
      isRecurringRuleDue(
        { isActive: true, nextRunDate: new Date("2026-04-01T00:00:00.000Z") },
        new Date("2026-04-01T00:00:00.000Z"),
      ),
    ).toBe(true);
    expect(
      isRecurringRuleDue(
        { isActive: false, nextRunDate: new Date("2026-04-01T00:00:00.000Z") },
        new Date("2026-04-02T00:00:00.000Z"),
      ),
    ).toBe(false);
    expect(
      isRecurringRuleDue(
        { isActive: true, nextRunDate: new Date("2026-04-05T00:00:00.000Z") },
        new Date("2026-04-01T00:00:00.000Z"),
      ),
    ).toBe(false);

    expect(
      buildRecurringOccurrenceKey(
        "rule-abc",
        new Date("2026-04-01T14:30:00.000Z"),
      ),
    ).toBe("recurring:rule-abc:2026-04-01");

    // Valid EXPENSE
    expect(() =>
      validateRecurringRuleInput({
        name: "Internet Bill",
        type: "EXPENSE",
        amount: Money.fromString("450000.00"),
        categoryId: "cat-internet",
        accountSourceId: "acc-bank",
        accountDestId: null,
        frequency: "MONTHLY",
        nextRunDate: NOW,
      }),
    ).not.toThrow();

    // Rejects categoryId on TRANSFER
    expect(() =>
      validateRecurringRuleInput({
        name: "Monthly Transfer",
        type: "TRANSFER",
        amount: Money.fromString("1000000.00"),
        categoryId: "cat-1",
        accountSourceId: "acc-1",
        accountDestId: "acc-2",
        frequency: "MONTHLY",
        nextRunDate: NOW,
      }),
    ).toThrow(ValidationError);

    // Rejects zero amount
    expect(() =>
      validateRecurringRuleInput({
        name: "Zero Bill",
        type: "EXPENSE",
        amount: Money.zero(),
        categoryId: null,
        accountSourceId: "acc-1",
        accountDestId: null,
        frequency: "WEEKLY",
        nextRunDate: NOW,
      }),
    ).toThrow(ValidationError);
  });

  it("enforces CRON_SECRET Bearer authentication using constant-time verification", () => {
    delete process.env.CRON_SECRET;
    expect(() =>
      requireCronSecret(new Request("http://localhost/api/v1/cron/recurring")),
    ).toThrow(AppError);

    process.env.CRON_SECRET = "super-secret-cron-token-2026";

    expect(() =>
      requireCronSecret(new Request("http://localhost/api/v1/cron/recurring")),
    ).toThrow(UnauthorizedError);

    expect(() =>
      requireCronSecret(
        new Request("http://localhost/api/v1/cron/recurring", {
          headers: { authorization: "Bearer wrong-secret" },
        }),
      ),
    ).toThrow(UnauthorizedError);

    expect(() =>
      requireCronSecret(
        new Request("http://localhost/api/v1/cron/recurring", {
          headers: {
            authorization: "Bearer super-secret-cron-token-2026",
          },
        }),
      ),
    ).not.toThrow();
  });

  it("orchestrates autoPost, confirm-first idempotency, concurrent skip, and per-rule failure isolation in RunRecurringCronUseCase", async () => {
    const autoPostRule = makeRule({
      id: "rule-auto",
      name: "Salary",
      autoPost: true,
    });
    const confirmRule = makeRule({
      id: "rule-confirm",
      name: "Electricity",
      type: "EXPENSE",
      amount: "850000.00",
      accountSourceId: "acc-bank",
      accountDestId: null,
      autoPost: false,
    });
    const concurrentSkipRule = makeRule({
      id: "rule-concurrent",
      name: "Already Claimed",
      autoPost: true,
    });
    const failingRule = makeRule({
      id: "rule-fail",
      name: "Broken Account",
      accountDestId: "acc-archived",
      autoPost: true,
    });

    const sentReminderKeys = new Set<string>();

    const mockUow: RecurringExecutionUnitOfWork = {
      findAccountById: vi.fn(async (_hh, accId) => ({
        id: accId,
        householdId: "hh-1",
        ownerMemberId: "mem-1",
        name: accId,
        type: "BANK" as const,
        isShared: true,
        isEmergencyFund: false,
        balance: Money.fromString("10000000.00"),
        creditLimit: null,
        availableLimit: null,
        isActive: accId !== "acc-archived",
        archivedAt: accId === "acc-archived" ? NOW : null,
        createdAt: NOW,
        updatedAt: NOW,
      })),
      findCategoryById: vi.fn(async () => null),
      memberExistsInHousehold: vi.fn(async () => true),
      claimRuleOccurrence: vi.fn(
        async (_hh, ruleId) => ruleId !== "rule-concurrent",
      ),
      createTransaction: vi.fn(async (householdId, input) => ({
        id: `tx-${input.type}-${Math.random().toString(36).slice(2, 6)}`,
        householdId,
        memberId: input.memberId,
        date: input.date,
        periodYm: input.periodYm,
        type: input.type,
        amount: input.amount,
        categoryId: input.categoryId,
        accountSourceId: input.accountSourceId,
        accountDestId: input.accountDestId,
        financialTargetId: null,
        eventBudgetId: null,
        eventBudgetItemId: null,
        loanInstallmentId: null,
        isReimbursable: false,
        isSplit: false,
        note: input.note,
        createdBy: input.createdBy,
        updatedBy: null,
        createdAt: NOW,
        updatedAt: NOW,
      })),
      applyAccountBalanceDeltas: vi.fn(async () => undefined),
      ensureMonthlyBudgetForPeriod: vi.fn(async () => undefined),
      findExistingReminderNotification: vi.fn(async (_hh, _m, key) =>
        sentReminderKeys.has(key) ? { id: `notif-${key}` } : null,
      ),
      createReminderNotification: vi.fn(async (_hh, input) => {
        const key = String(input.metadata.idempotencyKey);
        sentReminderKeys.add(key);
        return { id: `notif-${key}` };
      }),
      markReminderNotificationsRead: vi.fn(async () => undefined),
      findRuleById: vi.fn(async () => null),
    };

    const mockRepo = {
      runInTransaction: vi.fn(async (work) => work(mockUow)),
      listDueActiveRules: vi.fn(async () => [
        autoPostRule,
        confirmRule,
        concurrentSkipRule,
        failingRule,
      ]),
    } as unknown as RecurringRuleRepository;

    const useCase = new RunRecurringCronUseCase(mockRepo);
    const run1 = await useCase.execute(NOW);

    expect(run1.evaluatedCount).toBe(4);
    expect(run1.autoPostedCount).toBe(1);
    expect(run1.remindersCreatedCount).toBe(1);
    expect(run1.skippedConcurrentCount).toBe(1);
    expect(run1.failedCount).toBe(1);

    expect(run1.results.find((r) => r.ruleId === "rule-auto")?.outcome).toBe(
      "AUTO_POSTED",
    );
    expect(run1.results.find((r) => r.ruleId === "rule-confirm")?.outcome).toBe(
      "REMINDER_CREATED",
    );
    expect(
      run1.results.find((r) => r.ruleId === "rule-concurrent")?.outcome,
    ).toBe("SKIPPED_ALREADY_PROCESSED");
    expect(run1.results.find((r) => r.ruleId === "rule-fail")?.errorCode).toBe(
      "ACCOUNT_ARCHIVED",
    );

    // Re-running confirm-first rule is idempotent (REMINDER_ALREADY_SENT)
    (mockRepo.listDueActiveRules as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      [confirmRule],
    );
    const run2 = await useCase.execute(NOW);
    expect(run2.remindersCreatedCount).toBe(0);
    expect(run2.remindersSkippedCount).toBe(1);
    expect(run2.results[0]?.outcome).toBe("REMINDER_ALREADY_SENT");
  });
});
