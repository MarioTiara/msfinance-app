import { ArchiveCategoryUseCase } from "@/modules/budgeting/application/category.usecases";
import { categoryRepository } from "@/modules/budgeting/infrastructure/prisma-category.repository";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const archiveCategoryUseCase = new ArchiveCategoryUseCase(categoryRepository);

interface ArchiveCategoryRouteContext {
  params: Promise<{ id: string }>;
}

async function handleArchive(
  request: Request,
  context: ArchiveCategoryRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await archiveCategoryUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: ArchiveCategoryRouteContext,
) {
  return handleArchive(request, context);
}

export async function PATCH(
  request: Request,
  context: ArchiveCategoryRouteContext,
) {
  return handleArchive(request, context);
}
