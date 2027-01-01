import {
  GetLoanUseCase,
  UpdateLoanUseCase,
} from "@/modules/debt/application/loan.usecases";
import { loanRepository } from "@/modules/debt/infrastructure/prisma-loan.repository";
import { UpdateLoanSchema } from "@/modules/debt/interface/loan.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getLoanUseCase = new GetLoanUseCase(loanRepository);
const updateLoanUseCase = new UpdateLoanUseCase(loanRepository);

interface LoanRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: LoanRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const loan = await getLoanUseCase.execute(ctx, id);
    return ok(loan);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: LoanRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateLoanSchema.parse(body);

    const loan = await updateLoanUseCase.execute(ctx, id, dto);
    return ok(loan);
  } catch (error) {
    return errorResponse(error);
  }
}
