import type { EmailSender } from "@/modules/analytics/domain/email-sender.port";
import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import type { NotificationRepository } from "@/modules/analytics/domain/notification.repository";
import {
  toNotificationDto,
  type BulkMarkNotificationsReadDto,
  type BulkMarkNotificationsReadResponseDto,
  type ListNotificationsQueryDto,
  type NotificationDto,
} from "@/modules/analytics/interface/notification.dto";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError } from "@/shared/domain/errors";

export interface ListNotificationsResponse {
  items: NotificationDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
    unreadCount: number;
  };
}

export class ListNotificationsUseCase {
  constructor(private readonly repository: NotificationRepository) {}

  public async execute(
    ctx: TenantContext,
    query: ListNotificationsQueryDto,
  ): Promise<ListNotificationsResponse> {
    const result = await this.repository.listForMember(
      ctx.householdId,
      ctx.memberId,
      {
        isRead: query.isRead,
        type: query.type,
        page: query.page,
        limit: query.limit,
      },
    );

    return {
      items: result.items.map(toNotificationDto),
      meta: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        unreadCount: result.unreadCount,
      },
    };
  }
}

export class MarkNotificationReadUseCase {
  constructor(private readonly repository: NotificationRepository) {}

  public async execute(
    ctx: TenantContext,
    notificationId: string,
    isRead: boolean = true,
  ): Promise<NotificationDto> {
    const updated = await this.repository.markAsRead(
      ctx.householdId,
      ctx.memberId,
      notificationId,
      isRead,
    );

    if (!updated) {
      throw new NotFoundError(
        "Notification not found",
        "NOTIFICATION_NOT_FOUND",
      );
    }

    return toNotificationDto(updated);
  }
}

export class BulkMarkNotificationsReadUseCase {
  constructor(private readonly repository: NotificationRepository) {}

  public async execute(
    ctx: TenantContext,
    input: BulkMarkNotificationsReadDto,
  ): Promise<BulkMarkNotificationsReadResponseDto> {
    const updatedCount = await this.repository.markManyAsRead(
      ctx.householdId,
      ctx.memberId,
      input.markAllRead ? undefined : input.notificationIds,
    );
    const unreadCount = await this.repository.countUnreadForMember(
      ctx.householdId,
      ctx.memberId,
    );

    return {
      updatedCount,
      unreadCount,
    };
  }
}

/**
 * Best-effort post-commit email delivery for newly created Over-Budget alerts.
 * Called strictly AFTER `prisma.$transaction` commits so an email outage never
 * rolls back or blocks a valid financial transaction.
 */
export async function dispatchBudgetAlertEmails(
  sender: EmailSender | undefined,
  dispatches: readonly CreatedBudgetAlertDispatch[],
): Promise<void> {
  if (!sender || dispatches.length === 0) {
    return;
  }

  for (const item of dispatches) {
    const meta = item.notification.metadata ?? {};
    const householdName =
      typeof meta.householdName === "string" ? meta.householdName : "MSFinance";
    const severityTag =
      item.notification.type === "OVER_BUDGET"
        ? "[Over Budget]"
        : "[Budget Warning]";

    try {
      await sender.send({
        to: item.recipientEmail,
        subject: `${severityTag} ${householdName} — ${item.notification.title}`,
        text: [
          `Hi ${item.recipientName},`,
          "",
          item.notification.message,
          "",
          "— MSFinance",
        ].join("\n"),
        metadata: meta,
      });
    } catch {
      // Never fail an already-committed financial transaction due to email delivery errors
    }
  }
}
