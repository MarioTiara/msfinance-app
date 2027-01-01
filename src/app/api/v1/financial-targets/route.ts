import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  CreateFinancialTargetUseCase,
  ListFinancialTargetsUseCase,
} from "@/modules/wealth/application/financial-target.usecases";
import { financialTargetRepository } from "@/modules/wealth/infrastructure/prisma-financial-target.repository";
import {
  CreateFinancialTargetSchema,
  ListFinancialTargetsQuerySchema,
} from "@/modules/wealth/interface/financial-target.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listFinancialTargetsUseCase = new ListFinancialTargetsUseCase(
  financialTargetRepository,
);
const createFinancialTargetUseCase = new CreateFinancialTargetUseCase(
  financialTargetRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListFinancialTargetsQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      fundingType: url.searchParams.get("fundingType") ?? undefined,
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
    });

    const result = await listFinancialTargetsUseCase.execute(ctx, query);
    return ok(result.items, { meta: result.meta });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateFinancialTargetSchema.parse(body);

    const target = await createFinancialTargetUseCase.execute(ctx, dto);
    return created(target);
  } catch (error) {
    return errorResponse(error);
  }
}
