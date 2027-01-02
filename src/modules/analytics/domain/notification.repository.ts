import type {
  CreateNotificationInput,
  ListNotificationsFilter,
  ListNotificationsResult,
  NotificationEntity,
  NotificationType,
  RecurringBillReminderCandidate,
  UnpaidLoanInstallmentReminderCandidate,
  WeeklyDigestHouseholdDataset,
} from "./notification.entity";

export interface WeeklyDigestQueryWindow {
  asOf: Date;
  weekStart: Date;
  weekEnd: Date;
  weekKey: string;
  periodYm: string;
  upcomingEnd: Date;
}

export interface NotificationRepository {
  listForMember(
    householdId: string,
    memberId: string,
    filter: ListNotificationsFilter,
  ): Promise<ListNotificationsResult>;

  findByIdForMember(
    householdId: string,
    memberId: string,
    notificationId: string,
  ): Promise<NotificationEntity | null>;

  countUnreadForMember(householdId: string, memberId: string): Promise<number>;

  markAsRead(
    householdId: string,
    memberId: string,
    notificationId: string,
    isRead?: boolean,
  ): Promise<NotificationEntity | null>;

  markManyAsRead(
    householdId: string,
    memberId: string,
    notificationIds?: readonly string[],
  ): Promise<number>;

  findByIdempotencyKey(
    householdId: string,
    memberId: string,
    type: NotificationType,
    idempotencyKey: string,
  ): Promise<NotificationEntity | null>;

  create(
    householdId: string,
    input: CreateNotificationInput,
  ): Promise<NotificationEntity>;

  findUnpaidLoanInstallmentsInDateRange(
    startInclusive: Date,
    endInclusive: Date,
  ): Promise<UnpaidLoanInstallmentReminderCandidate[]>;

  findActiveRecurringBillsInDateRange(
    startInclusive: Date,
    endInclusive: Date,
  ): Promise<RecurringBillReminderCandidate[]>;

  listHouseholdsForWeeklyDigest(
    window: WeeklyDigestQueryWindow,
  ): Promise<WeeklyDigestHouseholdDataset[]>;
}
