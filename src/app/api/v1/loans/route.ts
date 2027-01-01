import {
  CreateLoanUseCase,
  ListLoansUseCase,
} from "@/modules/debt/application/loan.usecases";
import { loanRepository } from "@/modules/debt/infrastructure/prisma-loan.repository";
import {
  CreateLoanSchema,
  ListLoansQuerySchema,
} from "@/modules/debt/interface/loan.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { created, errorResponse, ok } from "@/shared/http/response";

const listLoansUseCase = new ListLoansUseCase(loanRepository);
const createLoanUseCase = new CreateLoanUseCase(loanRepository);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListLoansQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      type: url.searchParams.get("type") ?? undefined,
      paymentScheme: url.searchParams.get("paymentScheme") ?? undefined,
      accountId: url.searchParams.get("accountId") ?? undefined,
    });

    const loans = await listLoansUseCase.execute(ctx, query);
    return ok(loans);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateLoanSchema.parse(body);

    const loan = await createLoanUseCase.execute(ctx, dto);
    return created(loan);
  } catch (error) {
    return errorResponse(error);
  }
}
