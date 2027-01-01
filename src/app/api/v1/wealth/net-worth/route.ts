import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { GetNetWorthSummaryUseCase } from "@/modules/wealth/application/net-worth.usecase";
import { physicalAssetRepository } from "@/modules/wealth/infrastructure/prisma-physical-asset.repository";
import { errorResponse, ok } from "@/shared/http/response";

const getNetWorthSummaryUseCase = new GetNetWorthSummaryUseCase(
  physicalAssetRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const summary = await getNetWorthSummaryUseCase.execute(ctx);
    return ok(summary);
  } catch (error) {
    return errorResponse(error);
  }
}
