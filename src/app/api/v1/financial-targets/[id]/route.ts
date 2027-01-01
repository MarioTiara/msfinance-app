import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  DeleteFinancialTargetUseCase,
  GetFinancialTargetUseCase,
  UpdateFinancialTargetUseCase,
} from "@/modules/wealth/application/financial-target.usecases";
import { financialTargetRepository } from "@/modules/wealth/infrastructure/prisma-financial-target.repository";
import { UpdateFinancialTargetSchema } from "@/modules/wealth/interface/financial-target.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getFinancialTargetUseCase = new GetFinancialTargetUseCase(
  financialTargetRepository,
);
const updateFinancialTargetUseCase = new UpdateFinancialTargetUseCase(
  financialTargetRepository,
);
const deleteFinancialTargetUseCase = new DeleteFinancialTargetUseCase(
  financialTargetRepository,
);

interface FinancialTargetRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: FinancialTargetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const target = await getFinancialTargetUseCase.execute(ctx, id);
    return ok(target);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: FinancialTargetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateFinancialTargetSchema.parse(body);

    const target = await updateFinancialTargetUseCase.execute(ctx, id, dto);
    return ok(target);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: FinancialTargetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deleteFinancialTargetUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
