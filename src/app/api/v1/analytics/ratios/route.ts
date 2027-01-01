import { GetFinancialHealthRatiosUseCase } from "@/modules/analytics/application/get-financial-ratios.usecase";
import { analyticsRatiosRepository } from "@/modules/analytics/infrastructure/prisma-ratios.repository";
import { FinancialRatiosQuerySchema } from "@/modules/analytics/interface/ratios.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getFinancialHealthRatiosUseCase = new GetFinancialHealthRatiosUseCase(
  analyticsRatiosRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const { searchParams } = new URL(request.url);
    const query = FinancialRatiosQuerySchema.parse({
      period: searchParams.get("period") ?? undefined,
      emergencyFundMonths: searchParams.get("emergencyFundMonths") ?? undefined,
    });

    const result = await getFinancialHealthRatiosUseCase.execute(ctx, query);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
