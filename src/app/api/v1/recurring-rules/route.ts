import {
  CreateRecurringRuleUseCase,
  ListRecurringRulesUseCase,
} from "@/modules/analytics/application/recurring-rule.usecases";
import { recurringRuleRepository } from "@/modules/analytics/infrastructure/prisma-recurring.repository";
import {
  CreateRecurringRuleSchema,
  ListRecurringRulesQuerySchema,
} from "@/modules/analytics/interface/recurring.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { created, errorResponse, ok } from "@/shared/http/response";

const listRecurringRulesUseCase = new ListRecurringRulesUseCase(
  recurringRuleRepository,
);
const createRecurringRuleUseCase = new CreateRecurringRuleUseCase(
  recurringRuleRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const { searchParams } = new URL(request.url);
    const query = ListRecurringRulesQuerySchema.parse({
      isActive: searchParams.get("isActive") ?? undefined,
      autoPost: searchParams.get("autoPost") ?? undefined,
      dueOnly: searchParams.get("dueOnly") ?? undefined,
      frequency: searchParams.get("frequency") ?? undefined,
      type: searchParams.get("type") ?? undefined,
    });

    const rules = await listRecurringRulesUseCase.execute(ctx, query);
    return ok(rules, { meta: { total: rules.length } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body = await request.json();
    const input = CreateRecurringRuleSchema.parse(body);

    const rule = await createRecurringRuleUseCase.execute(ctx, input);
    return created(rule);
  } catch (error) {
    return errorResponse(error);
  }
}
