import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type { EmailMessage } from "./email-sender.port";
import type {
  BillReminderWindow,
  BillSourceType,
  BudgetAlertDecision,
  BudgetAlertSnapshot,
  BudgetAlertType,
  NotificationRecipient,
  WeeklyDigestBudgetCategoryItem,
  WeeklyDigestHouseholdDataset,
} from "./notification.entity";

export const BUDGET_ALERT_WARNING_PERCENT = 80;
export const BUDGET_ALERT_OVER_PERCENT = 100;
export const BILL_REMINDER_DAYS_BEFORE = [3, 1] as const;
export const WEEKLY_DIGEST_UPCOMING_DAYS = 7;
export const WEEKLY_DIGEST_TOP_CATEGORIES_LIMIT = 5;

const MS_PER_DAY = 86_400_000;

function divideHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new ValidationError("Division by zero is not allowed");
  }

  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;

  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;

  return negative ? -rounded : rounded;
}

/**
 * Exact percentage calculation using integer minor units (no floating-point drift).
 */
export function computeBudgetUtilizationPercent(
  actualAmount: Money,
  plannedAmount: Money,
): number | null {
  const plannedMinor = plannedAmount.toMinorUnits();
  if (plannedMinor <= 0n) {
    return null;
  }

  const bps = divideHalfAwayFromZero(
    actualAmount.toMinorUnits() * 10_000n,
    plannedMinor,
  );
  return Number(bps) / 100;
}

export function buildBudgetAlertIdempotencyKey(
  periodYm: string,
  categoryId: string,
  type: BudgetAlertType,
): string {
  return `budget_alert:${periodYm}:${categoryId}:${type}`;
}

/**
 * Pure domain threshold evaluator for real-time Over-Budget alerts:
 * - >= 80% and <= 100% -> BUDGET_WARNING
 * - > 100% (actualAmount > plannedAmount) -> OVER_BUDGET
 * Categories with no positive planned budget or zero spending emit no alert.
 */
export function evaluateBudgetThresholdAlert(
  snapshot: BudgetAlertSnapshot,
): BudgetAlertDecision | null {
  if (!snapshot.plannedAmount.isPositive() || !snapshot.actualAmount.isPositive()) {
    return null;
  }

  const utilizationPercent =
    computeBudgetUtilizationPercent(
      snapshot.actualAmount,
      snapshot.plannedAmount,
    ) ?? 0;
  const remainingAmount = snapshot.plannedAmount.subtract(snapshot.actualAmount);
  const currency = snapshot.baseCurrency ?? "IDR";

  if (snapshot.actualAmount.greaterThan(snapshot.plannedAmount)) {
    const overBudgetAmount = snapshot.actualAmount.subtract(
      snapshot.plannedAmount,
    );
    const overBudgetPercent =
      computeBudgetUtilizationPercent(
        overBudgetAmount,
        snapshot.plannedAmount,
      ) ?? 0;
    const idempotencyKey = buildBudgetAlertIdempotencyKey(
      snapshot.periodYm,
      snapshot.categoryId,
      "OVER_BUDGET",
    );

    return {
      type: "OVER_BUDGET",
      utilizationPercent,
      plannedAmount: snapshot.plannedAmount,
      actualAmount: snapshot.actualAmount,
      remainingAmount,
      overBudgetAmount,
      idempotencyKey,
      title: `Over budget: ${snapshot.categoryName}`,
      message: `${snapshot.categoryName} exceeded its ${snapshot.periodYm} budget (${utilizationPercent.toFixed(2)}% used, over by ${currency} ${overBudgetAmount.toDecimalString()}).`,
      metadata: {
        idempotencyKey,
        periodYm: snapshot.periodYm,
        categoryId: snapshot.categoryId,
        categoryName: snapshot.categoryName,
        plannedAmount: snapshot.plannedAmount.toDecimalString(),
        actualAmount: snapshot.actualAmount.toDecimalString(),
        remainingAmount: remainingAmount.toDecimalString(),
        overBudgetAmount: overBudgetAmount.toDecimalString(),
        utilizationPercent,
        overBudgetPercent,
        thresholdPercent: BUDGET_ALERT_OVER_PERCENT,
        currency,
      },
    };
  }

  if (utilizationPercent >= BUDGET_ALERT_WARNING_PERCENT) {
    const idempotencyKey = buildBudgetAlertIdempotencyKey(
      snapshot.periodYm,
      snapshot.categoryId,
      "BUDGET_WARNING",
    );

    return {
      type: "BUDGET_WARNING",
      utilizationPercent,
      plannedAmount: snapshot.plannedAmount,
      actualAmount: snapshot.actualAmount,
      remainingAmount,
      overBudgetAmount: null,
      idempotencyKey,
      title: `Budget warning (80%+): ${snapshot.categoryName}`,
      message: `${snapshot.categoryName} has reached ${utilizationPercent.toFixed(2)}% of its ${snapshot.periodYm} budget (${currency} ${remainingAmount.toDecimalString()} remaining).`,
      metadata: {
        idempotencyKey,
        periodYm: snapshot.periodYm,
        categoryId: snapshot.categoryId,
        categoryName: snapshot.categoryName,
        plannedAmount: snapshot.plannedAmount.toDecimalString(),
        actualAmount: snapshot.actualAmount.toDecimalString(),
        remainingAmount: remainingAmount.toDecimalString(),
        overBudgetAmount: null,
        utilizationPercent,
        thresholdPercent: BUDGET_ALERT_WARNING_PERCENT,
        currency,
      },
    };
  }

  return null;
}

/**
 * Filters household members eligible to receive a budget alert for `categoryId`:
 * - Household OWNER always receives alerts.
 * - Active MEMBERs with "budgets" or "transactions" access receive alerts ONLY
 *   if they are not category-restricted or `categoryId` is in their allowlist.
 */
export function filterBudgetAlertRecipients(
  recipients: readonly NotificationRecipient[],
  categoryId: string,
): NotificationRecipient[] {
  const seen = new Set<string>();
  const eligible: NotificationRecipient[] = [];

  for (const recipient of recipients) {
    if (seen.has(recipient.memberId)) {
      continue;
    }

    if (recipient.role === "OWNER") {
      seen.add(recipient.memberId);
      eligible.push(recipient);
      continue;
    }

    const hasMenuAccess =
      recipient.allowedMenus.includes("budgets") ||
      recipient.allowedMenus.includes("transactions");
    if (!hasMenuAccess) {
      continue;
    }

    if (
      recipient.isCategoryRestricted &&
      !recipient.allowedCategoryIds.includes(categoryId)
    ) {
      continue;
    }

    seen.add(recipient.memberId);
    eligible.push(recipient);
  }

  return eligible;
}

export function composeBudgetAlertEmail(params: {
  recipient: NotificationRecipient;
  householdName: string;
  decision: BudgetAlertDecision;
}): EmailMessage {
  const { recipient, householdName, decision } = params;
  const severityTag =
    decision.type === "OVER_BUDGET" ? "[Over Budget]" : "[Budget Warning]";

  return {
    to: recipient.email,
    subject: `${severityTag} ${householdName} — ${decision.title}`,
    text: [
      `Hi ${recipient.name},`,
      "",
      decision.message,
      "",
      `Planned: ${decision.plannedAmount.toDecimalString()}`,
      `Actual: ${decision.actualAmount.toDecimalString()}`,
      `Utilization: ${decision.utilizationPercent.toFixed(2)}%`,
      "",
      "— MSFinance",
    ].join("\n"),
    metadata: decision.metadata,
  };
}

// ============================================================================
// Bill Due Reminder Rules (D-3 and D-1)
// ============================================================================

export function toUtcDateOnlyString(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toUtcStartOfDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0),
  );
}

export function toUtcEndOfDay(date: Date): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      23,
      59,
      59,
      999,
    ),
  );
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/**
 * Computes exact UTC calendar day difference `dueDate - asOf`.
 * Example: asOf = 2026-04-10, dueDate = 2026-04-13 => 3 (D-3).
 */
export function computeDaysUntilDue(asOf: Date, dueDate: Date): number {
  const asOfDay = toUtcStartOfDay(asOf).getTime();
  const dueDay = toUtcStartOfDay(dueDate).getTime();
  return Math.round((dueDay - asOfDay) / MS_PER_DAY);
}

/**
 * Classifies whether a bill due date falls into the D-3 or D-1 reminder window.
 */
export function classifyBillReminderWindow(
  asOf: Date,
  dueDate: Date,
): BillReminderWindow | null {
  const days = computeDaysUntilDue(asOf, dueDate);
  if (days === 3) {
    return "D_3";
  }
  if (days === 1) {
    return "D_1";
  }
  return null;
}

/**
 * Returns the inclusive UTC date bounds covering both D-1 and D-3 from `asOf`.
 */
export function getBillReminderQueryBounds(asOf: Date): {
  startInclusive: Date;
  endInclusive: Date;
} {
  const baseDay = toUtcStartOfDay(asOf);
  return {
    startInclusive: addUtcDays(baseDay, 1),
    endInclusive: toUtcEndOfDay(addUtcDays(baseDay, 3)),
  };
}

export function buildBillReminderIdempotencyKey(
  sourceType: BillSourceType,
  sourceId: string,
  dueDate: Date,
  window: BillReminderWindow,
): string {
  return `bill_due:${sourceType}:${sourceId}:${toUtcDateOnlyString(dueDate)}:${window}`;
}

export function filterLoanBillReminderRecipients(
  recipients: readonly NotificationRecipient[],
): NotificationRecipient[] {
  const seen = new Set<string>();
  const eligible: NotificationRecipient[] = [];

  for (const recipient of recipients) {
    if (seen.has(recipient.memberId)) {
      continue;
    }
    if (recipient.role === "OWNER" || recipient.allowedMenus.includes("debt")) {
      seen.add(recipient.memberId);
      eligible.push(recipient);
    }
  }

  return eligible;
}

export function filterRecurringBillReminderRecipients(
  recipients: readonly NotificationRecipient[],
  ruleMemberId: string,
): NotificationRecipient[] {
  const seen = new Set<string>();
  const eligible: NotificationRecipient[] = [];

  for (const recipient of recipients) {
    if (seen.has(recipient.memberId)) {
      continue;
    }
    if (recipient.role === "OWNER" || recipient.memberId === ruleMemberId) {
      seen.add(recipient.memberId);
      eligible.push(recipient);
    }
  }

  return eligible;
}

export function composeBillDueNotificationAndEmail(params: {
  sourceType: BillSourceType;
  sourceId: string;
  sourceName: string;
  householdName: string;
  baseCurrency: string;
  dueDate: Date;
  amount: Money;
  window: BillReminderWindow;
  recipient: NotificationRecipient;
  extraMetadata?: Record<string, unknown>;
}): {
  idempotencyKey: string;
  title: string;
  message: string;
  metadata: Record<string, unknown>;
  email: EmailMessage;
} {
  const daysUntilDue = params.window === "D_3" ? 3 : 1;
  const dueDateLabel = toUtcDateOnlyString(params.dueDate);
  const dayPhrase = daysUntilDue === 1 ? "tomorrow (D-1)" : "in 3 days (D-3)";
  const idempotencyKey = buildBillReminderIdempotencyKey(
    params.sourceType,
    params.sourceId,
    params.dueDate,
    params.window,
  );

  const title = `Bill due ${dayPhrase}: ${params.sourceName}`;
  const message = `${params.sourceName} (${params.baseCurrency} ${params.amount.toDecimalString()}) is due on ${dueDateLabel}.`;

  const metadata: Record<string, unknown> = {
    idempotencyKey,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    sourceName: params.sourceName,
    window: params.window,
    daysUntilDue,
    dueDate: dueDateLabel,
    amount: params.amount.toDecimalString(),
    currency: params.baseCurrency,
    ...(params.extraMetadata ?? {}),
  };

  const email: EmailMessage = {
    to: params.recipient.email,
    subject: `[Bill Reminder ${params.window === "D_3" ? "D-3" : "D-1"}] ${params.householdName} — ${params.sourceName}`,
    text: [
      `Hi ${params.recipient.name},`,
      "",
      `This is a reminder that ${params.sourceName} is due ${dayPhrase} (${dueDateLabel}).`,
      `Amount due: ${params.baseCurrency} ${params.amount.toDecimalString()}`,
      "",
      "— MSFinance",
    ].join("\n"),
    metadata,
  };

  return { idempotencyKey, title, message, metadata, email };
}

// ============================================================================
// Weekly Financial Digest Rules
// ============================================================================

/**
 * Computes ISO 8601 week key (`YYYY-Www`) and the UTC week-to-date range
 * starting Monday 00:00:00.000Z through end of `asOf` UTC day, plus upcoming
 * bills window `(asOf .. asOf + 7 days]`.
 */
export function computeWeeklyDigestRange(asOf: Date): {
  weekStart: Date;
  weekEnd: Date;
  weekKey: string;
  periodYm: string;
  upcomingEnd: Date;
} {
  const utcDayStart = toUtcStartOfDay(asOf);
  const utcDayEnd = toUtcEndOfDay(asOf);

  // ISO week starts on Monday (day 1). Convert JS Sunday=0 to 7.
  const isoDayOfWeek = utcDayStart.getUTCDay() === 0 ? 7 : utcDayStart.getUTCDay();
  const weekStart = addUtcDays(utcDayStart, -(isoDayOfWeek - 1));

  // ISO week year & week number (Thursday determines ISO week-year)
  const thursday = addUtcDays(weekStart, 3);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4, 0, 0, 0, 0));
  const jan4IsoDay = jan4.getUTCDay() === 0 ? 7 : jan4.getUTCDay();
  const week1Monday = addUtcDays(jan4, -(jan4IsoDay - 1));
  const weekNumber =
    Math.floor((weekStart.getTime() - week1Monday.getTime()) / (7 * MS_PER_DAY)) + 1;

  const weekKey = `${isoYear}-W${String(weekNumber).padStart(2, "0")}`;
  const periodYm = `${asOf.getUTCFullYear()}-${String(asOf.getUTCMonth() + 1).padStart(2, "0")}`;
  const upcomingEnd = toUtcEndOfDay(addUtcDays(utcDayStart, WEEKLY_DIGEST_UPCOMING_DAYS));

  return {
    weekStart,
    weekEnd: utcDayEnd,
    weekKey,
    periodYm,
    upcomingEnd,
  };
}

export function buildWeeklyDigestIdempotencyKey(
  householdId: string,
  memberId: string,
  weekKey: string,
): string {
  return `weekly_digest:${householdId}:${memberId}:${weekKey}`;
}

/**
 * Selects household members eligible for the full household Weekly Financial Digest.
 * Category-restricted members are excluded so family-wide totals are never leaked.
 */
export function filterWeeklyDigestRecipients(
  recipients: readonly NotificationRecipient[],
): NotificationRecipient[] {
  const seen = new Set<string>();
  const eligible: NotificationRecipient[] = [];

  for (const recipient of recipients) {
    if (seen.has(recipient.memberId)) {
      continue;
    }

    if (recipient.role === "OWNER") {
      seen.add(recipient.memberId);
      eligible.push(recipient);
      continue;
    }

    const hasDashboardOrAnalytics =
      recipient.allowedMenus.includes("dashboard") ||
      recipient.allowedMenus.includes("analytics");
    if (hasDashboardOrAnalytics && !recipient.isCategoryRestricted) {
      seen.add(recipient.memberId);
      eligible.push(recipient);
    }
  }

  return eligible;
}

/**
 * Ranks budget categories by highest utilization first, then actual spending,
 * and returns up to `limit` top categories for the weekly digest summary.
 */
export function selectTopBudgetCategories(
  items: readonly WeeklyDigestBudgetCategoryItem[],
  limit: number = WEEKLY_DIGEST_TOP_CATEGORIES_LIMIT,
): WeeklyDigestBudgetCategoryItem[] {
  return [...items]
    .sort((a, b) => {
      if (b.utilizationPercent !== a.utilizationPercent) {
        return b.utilizationPercent - a.utilizationPercent;
      }
      if (b.actualAmount.greaterThan(a.actualAmount)) return 1;
      if (a.actualAmount.greaterThan(b.actualAmount)) return -1;
      return a.categoryName.localeCompare(b.categoryName);
    })
    .slice(0, limit);
}

export function composeWeeklyDigestNotificationAndEmail(params: {
  dataset: WeeklyDigestHouseholdDataset;
  recipient: NotificationRecipient;
}): {
  idempotencyKey: string;
  title: string;
  message: string;
  metadata: Record<string, unknown>;
  email: EmailMessage;
} {
  const { dataset, recipient } = params;
  const topCategories = selectTopBudgetCategories(dataset.budgetCategories);
  const idempotencyKey = buildWeeklyDigestIdempotencyKey(
    dataset.householdId,
    recipient.memberId,
    dataset.weekKey,
  );

  const weekStartLabel = toUtcDateOnlyString(dataset.weekStart);
  const weekEndLabel = toUtcDateOnlyString(dataset.weekEnd);

  const title = `Weekly Financial Digest (${dataset.weekKey})`;
  const message = `Week-to-date spending (${weekStartLabel} to ${weekEndLabel}): ${dataset.baseCurrency} ${dataset.weeklySpent.toDecimalString()} across ${dataset.weeklyTransactionCount} transaction(s), with ${dataset.upcomingBills.length} upcoming bill(s) in the next ${WEEKLY_DIGEST_UPCOMING_DAYS} days.`;

  const topCategoriesPayload = topCategories.map((cat) => ({
    categoryId: cat.categoryId,
    categoryName: cat.categoryName,
    plannedAmount: cat.plannedAmount.toDecimalString(),
    actualAmount: cat.actualAmount.toDecimalString(),
    remainingAmount: cat.remainingAmount.toDecimalString(),
    utilizationPercent: cat.utilizationPercent,
  }));

  const upcomingBillsPayload = dataset.upcomingBills.map((bill) => ({
    sourceType: bill.sourceType,
    sourceId: bill.sourceId,
    name: bill.name,
    dueDate: toUtcDateOnlyString(bill.dueDate),
    amount: bill.amount.toDecimalString(),
    daysUntilDue: bill.daysUntilDue,
  }));

  const metadata: Record<string, unknown> = {
    idempotencyKey,
    weekKey: dataset.weekKey,
    periodYm: dataset.periodYm,
    weekStart: weekStartLabel,
    weekEnd: weekEndLabel,
    currency: dataset.baseCurrency,
    weeklySpent: dataset.weeklySpent.toDecimalString(),
    weeklyIncome: dataset.weeklyIncome.toDecimalString(),
    weeklyTransactionCount: dataset.weeklyTransactionCount,
    topBudgetCategories: topCategoriesPayload,
    upcomingBills: upcomingBillsPayload,
  };

  const budgetLines =
    topCategories.length > 0
      ? topCategories.map(
          (cat) =>
            `- ${cat.categoryName}: ${dataset.baseCurrency} ${cat.remainingAmount.toDecimalString()} remaining (${cat.utilizationPercent.toFixed(1)}% of ${dataset.baseCurrency} ${cat.plannedAmount.toDecimalString()} used)`,
        )
      : ["- No budgeted categories configured for this month."];

  const billLines =
    dataset.upcomingBills.length > 0
      ? dataset.upcomingBills.map(
          (bill) =>
            `- ${bill.name}: ${dataset.baseCurrency} ${bill.amount.toDecimalString()} due on ${toUtcDateOnlyString(bill.dueDate)} (D-${bill.daysUntilDue})`,
        )
      : ["- No upcoming bills in the next 7 days."];

  const email: EmailMessage = {
    to: recipient.email,
    subject: `[Weekly Digest ${dataset.weekKey}] ${dataset.householdName} Financial Summary`,
    text: [
      `Hi ${recipient.name},`,
      "",
      `Here is the weekly financial summary for ${dataset.householdName} (${weekStartLabel} to ${weekEndLabel}):`,
      "",
      `Week-to-Date Spending: ${dataset.baseCurrency} ${dataset.weeklySpent.toDecimalString()}`,
      `Week-to-Date Income: ${dataset.baseCurrency} ${dataset.weeklyIncome.toDecimalString()}`,
      `Transactions Logged: ${dataset.weeklyTransactionCount}`,
      "",
      "Top Budget Categories (Remaining Budget):",
      ...budgetLines,
      "",
      `Upcoming Bills (Next ${WEEKLY_DIGEST_UPCOMING_DAYS} Days):`,
      ...billLines,
      "",
      "— MSFinance",
    ].join("\n"),
    metadata,
  };

  return { idempotencyKey, title, message, metadata, email };
}
