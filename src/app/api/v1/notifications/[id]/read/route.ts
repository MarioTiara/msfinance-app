import { MarkNotificationReadUseCase } from "@/modules/analytics/application/notification.usecases";
import { notificationRepository } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const markNotificationReadUseCase = new MarkNotificationReadUseCase(
  notificationRepository,
);

interface NotificationReadRouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(
  request: Request,
  context: NotificationReadRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const updated = await markNotificationReadUseCase.execute(ctx, id, true);
    return ok(updated);
  } catch (error) {
    return errorResponse(error);
  }
}
