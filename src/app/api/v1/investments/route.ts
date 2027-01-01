import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  ListInvestmentsUseCase,
  RecordInvestmentUseCase,
} from "@/modules/wealth/application/investment.usecases";
import { investmentRepository } from "@/modules/wealth/infrastructure/prisma-investment.repository";
import {
  CreateInvestmentSchema,
  ListInvestmentsQuerySchema,
} from "@/modules/wealth/interface/investment.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listInvestmentsUseCase = new ListInvestmentsUseCase(investmentRepository);
const recordInvestmentUseCase = new RecordInvestmentUseCase(
  investmentRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListInvestmentsQuerySchema.parse({
      instrumentType: url.searchParams.get("instrumentType") ?? undefined,
      tickerOrName: url.searchParams.get("tickerOrName") ?? undefined,
      action: url.searchParams.get("action") ?? undefined,
      financialTargetId: url.searchParams.get("financialTargetId") ?? undefined,
    });

    const data = await listInvestmentsUseCase.execute(ctx, query);
    return ok(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateInvestmentSchema.parse(body);

    const data = await recordInvestmentUseCase.execute(ctx, dto);
    return created(data);
  } catch (error) {
    return errorResponse(error);
  }
}
