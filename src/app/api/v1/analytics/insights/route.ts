import { GetAnalyticsInsightsUseCase } from "@/modules/analytics/application/get-insights.usecase";
import { analyticsDashboardRepository } from "@/modules/analytics/infrastructure/prisma-dashboard.repository";
import { AnalyticsInsightsQuerySchema } from "@/modules/analytics/interface/dashboard.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getAnalyticsInsightsUseCase = new GetAnalyticsInsightsUseCase(
  analyticsDashboardRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const { searchParams } = new URL(request.url);
    const query = AnalyticsInsightsQuerySchema.parse({
      period: searchParams.get("period") ?? undefined,
      emergencyFundMonths: searchParams.get("emergencyFundMonths") ?? undefined,
    });

    const result = await getAnalyticsInsightsUseCase.execute(ctx, query);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
