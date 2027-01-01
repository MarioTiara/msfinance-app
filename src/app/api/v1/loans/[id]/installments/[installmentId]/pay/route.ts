import { PayLoanInstallmentUseCase } from "@/modules/debt/application/pay-loan-installment.usecase";
import { PayLoanInstallmentSchema } from "@/modules/debt/interface/loan.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { ledgerRepository } from "@/modules/ledger/infrastructure/prisma-ledger.repository";
import { created, errorResponse } from "@/shared/http/response";

const payLoanInstallmentUseCase = new PayLoanInstallmentUseCase(
  ledgerRepository,
);

interface PayInstallmentRouteContext {
  params: Promise<{ id: string; installmentId: string }>;
}

export async function POST(
  request: Request,
  context: PayInstallmentRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id, installmentId } = await context.params;
    const body: unknown = await request.json();
    const dto = PayLoanInstallmentSchema.parse(body);

    const result = await payLoanInstallmentUseCase.execute(
      ctx,
      id,
      installmentId,
      dto,
    );
    return created(result);
  } catch (error) {
    return errorResponse(error);
  }
}
