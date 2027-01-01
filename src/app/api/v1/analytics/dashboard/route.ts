import { GetFamilyDashboardUseCase } from "@/modules/analytics/application/get-dashboard.usecase";
import { analyticsDashboardRepository } from "@/modules/analytics/infrastructure/prisma-dashboard.repository";
import { FamilyDashboardQuerySchema } from "@/modules/analytics/interface/dashboard.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getFamilyDashboardUseCase = new GetFamilyDashboardUseCase(
  analyticsDashboardRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const { searchParams } = new URL(request.url);
    const query = FamilyDashboardQuerySchema.parse({
      period: searchParams.get("period") ?? undefined,
      emergencyFundMonths: searchParams.get("emergencyFundMonths") ?? undefined,
      trendMonths: searchParams.get("trendMonths") ?? undefined,
      recentLimit: searchParams.get("recentLimit") ?? undefined,
      topInsightsLimit: searchParams.get("topInsightsLimit") ?? undefined,
    });

    const result = await getFamilyDashboardUseCase.execute(ctx, query);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
