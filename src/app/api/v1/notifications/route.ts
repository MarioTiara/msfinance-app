import {
  BulkMarkNotificationsReadUseCase,
  ListNotificationsUseCase,
} from "@/modules/analytics/application/notification.usecases";
import { notificationRepository } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import {
  BulkMarkNotificationsReadSchema,
  ListNotificationsQuerySchema,
} from "@/modules/analytics/interface/notification.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const listNotificationsUseCase = new ListNotificationsUseCase(
  notificationRepository,
);
const bulkMarkNotificationsReadUseCase = new BulkMarkNotificationsReadUseCase(
  notificationRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const { searchParams } = new URL(request.url);
    const query = ListNotificationsQuerySchema.parse({
      isRead: searchParams.get("isRead") ?? undefined,
      type: searchParams.get("type") ?? undefined,
      page: searchParams.get("page") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
    });

    const result = await listNotificationsUseCase.execute(ctx, query);
    return ok(result.items, { meta: result.meta });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const input = BulkMarkNotificationsReadSchema.parse(body);

    const result = await bulkMarkNotificationsReadUseCase.execute(ctx, input);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
