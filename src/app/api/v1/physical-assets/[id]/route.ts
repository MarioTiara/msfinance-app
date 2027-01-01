import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  DeletePhysicalAssetUseCase,
  GetPhysicalAssetUseCase,
  UpdatePhysicalAssetUseCase,
} from "@/modules/wealth/application/physical-asset.usecases";
import { physicalAssetRepository } from "@/modules/wealth/infrastructure/prisma-physical-asset.repository";
import { UpdatePhysicalAssetSchema } from "@/modules/wealth/interface/physical-asset.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getPhysicalAssetUseCase = new GetPhysicalAssetUseCase(
  physicalAssetRepository,
);
const updatePhysicalAssetUseCase = new UpdatePhysicalAssetUseCase(
  physicalAssetRepository,
);
const deletePhysicalAssetUseCase = new DeletePhysicalAssetUseCase(
  physicalAssetRepository,
);

interface PhysicalAssetRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: PhysicalAssetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const asset = await getPhysicalAssetUseCase.execute(ctx, id);
    return ok(asset);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: PhysicalAssetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdatePhysicalAssetSchema.parse(body);

    const asset = await updatePhysicalAssetUseCase.execute(ctx, id, dto);
    return ok(asset);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: PhysicalAssetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deletePhysicalAssetUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
