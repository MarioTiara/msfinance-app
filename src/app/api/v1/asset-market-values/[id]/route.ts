import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  DeleteAssetMarketValueUseCase,
  GetAssetMarketValueUseCase,
  UpdateAssetMarketValueUseCase,
} from "@/modules/wealth/application/asset-market-value.usecases";
import { investmentRepository } from "@/modules/wealth/infrastructure/prisma-investment.repository";
import { UpdateAssetMarketValueSchema } from "@/modules/wealth/interface/investment.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getMarketValueUseCase = new GetAssetMarketValueUseCase(
  investmentRepository,
);
const updateMarketValueUseCase = new UpdateAssetMarketValueUseCase(
  investmentRepository,
);
const deleteMarketValueUseCase = new DeleteAssetMarketValueUseCase(
  investmentRepository,
);

interface AssetMarketValueRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: AssetMarketValueRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const value = await getMarketValueUseCase.execute(ctx, id);
    return ok(value);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: AssetMarketValueRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateAssetMarketValueSchema.parse(body);

    const value = await updateMarketValueUseCase.execute(ctx, id, dto);
    return ok(value);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: AssetMarketValueRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deleteMarketValueUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
