import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  CreateEventBudgetUseCase,
  ListEventBudgetsUseCase,
} from "@/modules/wealth/application/event-budget.usecases";
import { eventBudgetRepository } from "@/modules/wealth/infrastructure/prisma-event-budget.repository";
import {
  CreateEventBudgetSchema,
  ListEventBudgetsQuerySchema,
} from "@/modules/wealth/interface/event-budget.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listEventBudgetsUseCase = new ListEventBudgetsUseCase(
  eventBudgetRepository,
);
const createEventBudgetUseCase = new CreateEventBudgetUseCase(
  eventBudgetRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListEventBudgetsQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
    });

    const result = await listEventBudgetsUseCase.execute(ctx, query);
    return ok(result.items, { meta: result.meta });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateEventBudgetSchema.parse(body);

    const budget = await createEventBudgetUseCase.execute(ctx, dto);
    return created(budget);
  } catch (error) {
    return errorResponse(error);
  }
}
