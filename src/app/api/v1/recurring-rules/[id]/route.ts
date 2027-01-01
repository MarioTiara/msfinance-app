import {
  DeleteRecurringRuleUseCase,
  GetRecurringRuleUseCase,
  UpdateRecurringRuleUseCase,
} from "@/modules/analytics/application/recurring-rule.usecases";
import { recurringRuleRepository } from "@/modules/analytics/infrastructure/prisma-recurring.repository";
import { UpdateRecurringRuleSchema } from "@/modules/analytics/interface/recurring.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getRecurringRuleUseCase = new GetRecurringRuleUseCase(
  recurringRuleRepository,
);
const updateRecurringRuleUseCase = new UpdateRecurringRuleUseCase(
  recurringRuleRepository,
);
const deleteRecurringRuleUseCase = new DeleteRecurringRuleUseCase(
  recurringRuleRepository,
);

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const rule = await getRecurringRuleUseCase.execute(ctx, id);
    return ok(rule);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body = await request.json();
    const input = UpdateRecurringRuleSchema.parse(body);

    const updated = await updateRecurringRuleUseCase.execute(ctx, id, input);
    return ok(updated);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const result = await deleteRecurringRuleUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
