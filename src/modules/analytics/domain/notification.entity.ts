import type { Money } from "@/shared/domain/money";

export const NOTIFICATION_TYPES = [
  "OVER_BUDGET",
  "BUDGET_WARNING",
  "BILL_DUE",
  "WEEKLY_DIGEST",
  "RECURRING_REMINDER",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationEntity {
  id: string;
  householdId: string;
  memberId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata: Record<string, unknown> | null;
  isRead: boolean;
  sentAt: Date;
}

export interface ListNotificationsFilter {
  isRead?: boolean;
  type?: NotificationType;
  page: number;
  limit: number;
}

export interface ListNotificationsResult {
  items: NotificationEntity[];
  total: number;
  unreadCount: number;
}

export interface CreateNotificationInput {
  memberId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata?: Record<string, unknown> | null;
}

export interface NotificationRecipient {
  memberId: string;
  name: string;
  email: string;
  role: "OWNER" | "MEMBER";
  allowedMenus: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
}

// ============================================================================
// Over-Budget Alert Domain Entities
// ============================================================================

export type BudgetAlertType = "BUDGET_WARNING" | "OVER_BUDGET";

export interface BudgetAlertSnapshot {
  householdId: string;
  householdName?: string;
  baseCurrency?: string;
  periodYm: string;
  categoryId: string;
  categoryName: string;
  plannedAmount: Money;
  actualAmount: Money;
}

export interface BudgetAlertDecision {
  type: BudgetAlertType;
  utilizationPercent: number;
  plannedAmount: Money;
  actualAmount: Money;
  remainingAmount: Money;
  overBudgetAmount: Money | null;
  idempotencyKey: string;
  title: string;
  message: string;
  metadata: Record<string, unknown>;
}

export interface CreatedBudgetAlertDispatch {
  notification: NotificationEntity;
  recipientEmail: string;
  recipientName: string;
}

// ============================================================================
// Bill Due Reminder Domain Entities (D-3 & D-1)
// ============================================================================

export type BillReminderWindow = "D_3" | "D_1";

export type BillSourceType = "LOAN_INSTALLMENT" | "RECURRING_BILL";

export interface UnpaidLoanInstallmentReminderCandidate {
  installmentId: string;
  loanId: string;
  loanName: string;
  installmentNo: number;
  tenorMonth: number;
  householdId: string;
  householdName: string;
  baseCurrency: string;
  dueDate: Date;
  totalAmount: Money;
  categoryId: string | null;
  recipients: NotificationRecipient[];
}

export interface RecurringBillReminderCandidate {
  ruleId: string;
  ruleName: string;
  householdId: string;
  householdName: string;
  baseCurrency: string;
  memberId: string;
  nextRunDate: Date;
  amount: Money;
  categoryId: string | null;
  autoPost: boolean;
  recipients: NotificationRecipient[];
}

export type BillReminderOutcome =
  | "CREATED"
  | "ALREADY_SENT"
  | "EMAIL_FAILED"
  | "FAILED";

export interface BillReminderEvaluationResult {
  sourceType: BillSourceType;
  sourceId: string;
  sourceName: string;
  householdId: string;
  memberId: string;
  window: BillReminderWindow;
  dueDate: Date;
  amount: Money;
  outcome: BillReminderOutcome;
  notificationId: string | null;
  emailDelivered: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronBillRemindersSummary {
  asOf: Date;
  evaluatedLoanInstallments: number;
  evaluatedRecurringBills: number;
  remindersCreatedCount: number;
  remindersSkippedCount: number;
  emailsSentCount: number;
  emailsFailedCount: number;
  failedCount: number;
  results: BillReminderEvaluationResult[];
}

// ============================================================================
// Weekly Financial Digest Domain Entities
// ============================================================================

export interface WeeklyDigestBudgetCategoryItem {
  categoryId: string;
  categoryName: string;
  plannedAmount: Money;
  actualAmount: Money;
  remainingAmount: Money;
  utilizationPercent: number;
}

export interface WeeklyDigestUpcomingBillItem {
  sourceType: BillSourceType;
  sourceId: string;
  name: string;
  dueDate: Date;
  amount: Money;
  daysUntilDue: number;
}

export interface WeeklyDigestHouseholdDataset {
  householdId: string;
  householdName: string;
  baseCurrency: string;
  weekStart: Date;
  weekEnd: Date;
  weekKey: string;
  periodYm: string;
  recipients: NotificationRecipient[];
  weeklySpent: Money;
  weeklyIncome: Money;
  weeklyTransactionCount: number;
  budgetCategories: WeeklyDigestBudgetCategoryItem[];
  upcomingBills: WeeklyDigestUpcomingBillItem[];
}

export type WeeklyDigestOutcome =
  | "SENT"
  | "ALREADY_SENT"
  | "EMAIL_FAILED"
  | "FAILED";

export interface WeeklyDigestRecipientResult {
  householdId: string;
  householdName: string;
  memberId: string;
  email: string;
  weekKey: string;
  outcome: WeeklyDigestOutcome;
  notificationId: string | null;
  emailDelivered: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CronWeeklyDigestSummary {
  asOf: Date;
  weekKey: string;
  weekStart: Date;
  weekEnd: Date;
  householdsEvaluated: number;
  digestsSentCount: number;
  digestsSkippedCount: number;
  emailsFailedCount: number;
  failedCount: number;
  results: WeeklyDigestRecipientResult[];
}
