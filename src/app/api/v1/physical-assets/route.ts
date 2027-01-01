import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  CreatePhysicalAssetUseCase,
  ListPhysicalAssetsUseCase,
} from "@/modules/wealth/application/physical-asset.usecases";
import { physicalAssetRepository } from "@/modules/wealth/infrastructure/prisma-physical-asset.repository";
import {
  CreatePhysicalAssetSchema,
  ListPhysicalAssetsQuerySchema,
} from "@/modules/wealth/interface/physical-asset.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listPhysicalAssetsUseCase = new ListPhysicalAssetsUseCase(
  physicalAssetRepository,
);
const createPhysicalAssetUseCase = new CreatePhysicalAssetUseCase(
  physicalAssetRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListPhysicalAssetsQuerySchema.parse({
      assetType: url.searchParams.get("assetType") ?? undefined,
      financialTargetId: url.searchParams.get("financialTargetId") ?? undefined,
    });

    const result = await listPhysicalAssetsUseCase.execute(ctx, query);
    return ok(result.items, { meta: result.meta });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreatePhysicalAssetSchema.parse(body);

    const asset = await createPhysicalAssetUseCase.execute(ctx, dto);
    return created(asset);
  } catch (error) {
    return errorResponse(error);
  }
}
