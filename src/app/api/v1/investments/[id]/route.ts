import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  DeleteInvestmentUseCase,
  GetInvestmentUseCase,
} from "@/modules/wealth/application/investment.usecases";
import { investmentRepository } from "@/modules/wealth/infrastructure/prisma-investment.repository";
import { errorResponse, ok } from "@/shared/http/response";

const getInvestmentUseCase = new GetInvestmentUseCase(investmentRepository);
const deleteInvestmentUseCase = new DeleteInvestmentUseCase(
  investmentRepository,
);

interface InvestmentRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: InvestmentRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const investment = await getInvestmentUseCase.execute(ctx, id);
    return ok(investment);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: InvestmentRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deleteInvestmentUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
