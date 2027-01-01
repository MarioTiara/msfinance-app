import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  DeleteEventBudgetUseCase,
  GetEventBudgetUseCase,
  UpdateEventBudgetUseCase,
} from "@/modules/wealth/application/event-budget.usecases";
import { eventBudgetRepository } from "@/modules/wealth/infrastructure/prisma-event-budget.repository";
import { UpdateEventBudgetSchema } from "@/modules/wealth/interface/event-budget.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getEventBudgetUseCase = new GetEventBudgetUseCase(eventBudgetRepository);
const updateEventBudgetUseCase = new UpdateEventBudgetUseCase(
  eventBudgetRepository,
);
const deleteEventBudgetUseCase = new DeleteEventBudgetUseCase(
  eventBudgetRepository,
);

interface EventBudgetRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: EventBudgetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const budget = await getEventBudgetUseCase.execute(ctx, id);
    return ok(budget);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: EventBudgetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateEventBudgetSchema.parse(body);

    const budget = await updateEventBudgetUseCase.execute(ctx, id, dto);
    return ok(budget);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: EventBudgetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deleteEventBudgetUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
