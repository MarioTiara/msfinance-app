import {
  GetCategoryUseCase,
  UpdateCategoryUseCase,
} from "@/modules/budgeting/application/category.usecases";
import { categoryRepository } from "@/modules/budgeting/infrastructure/prisma-category.repository";
import { UpdateCategorySchema } from "@/modules/budgeting/interface/category.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getCategoryUseCase = new GetCategoryUseCase(categoryRepository);
const updateCategoryUseCase = new UpdateCategoryUseCase(categoryRepository);

interface CategoryRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: CategoryRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const category = await getCategoryUseCase.execute(ctx, id);
    return ok(category);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: CategoryRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateCategorySchema.parse(body);

    const category = await updateCategoryUseCase.execute(ctx, id, dto);
    return ok(category);
  } catch (error) {
    return errorResponse(error);
  }
}
