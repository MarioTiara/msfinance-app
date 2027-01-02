import { MarkNotificationReadUseCase } from "@/modules/analytics/application/notification.usecases";
import { notificationRepository } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import { MarkNotificationReadSchema } from "@/modules/analytics/interface/notification.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const markNotificationReadUseCase = new MarkNotificationReadUseCase(
  notificationRepository,
);

interface NotificationRouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(
  request: Request,
  context: NotificationRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const rawText = await request.text();
    const body = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
    const input = MarkNotificationReadSchema.parse(body);

    const updated = await markNotificationReadUseCase.execute(
      ctx,
      id,
      input.isRead,
    );
    return ok(updated);
  } catch (error) {
    return errorResponse(error);
  }
}
