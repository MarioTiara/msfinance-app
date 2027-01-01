import { ConfirmRecurringRuleUseCase } from "@/modules/analytics/application/recurring-rule.usecases";
import { recurringRuleRepository } from "@/modules/analytics/infrastructure/prisma-recurring.repository";
import { ConfirmRecurringRuleSchema } from "@/modules/analytics/interface/recurring.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const confirmRecurringRuleUseCase = new ConfirmRecurringRuleUseCase(
  recurringRuleRepository,
);

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const rawText = await request.text();
    const parsedBody = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
    const input = ConfirmRecurringRuleSchema.parse(parsedBody);

    const result = await confirmRecurringRuleUseCase.execute(ctx, id, input);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
