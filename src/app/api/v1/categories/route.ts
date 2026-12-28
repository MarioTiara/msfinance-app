import {
  CreateCategoryUseCase,
  ListCategoriesUseCase,
} from "@/modules/budgeting/application/category.usecases";
import { categoryRepository } from "@/modules/budgeting/infrastructure/prisma-category.repository";
import {
  CreateCategorySchema,
  ListCategoriesQuerySchema,
} from "@/modules/budgeting/interface/category.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { created, errorResponse, ok } from "@/shared/http/response";

const listCategoriesUseCase = new ListCategoriesUseCase(categoryRepository);
const createCategoryUseCase = new CreateCategoryUseCase(categoryRepository);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListCategoriesQuerySchema.parse({
      type: url.searchParams.get("type") ?? undefined,
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
      parentId: url.searchParams.get("parentId") ?? undefined,
    });

    const categories = await listCategoriesUseCase.execute(ctx, query);
    return ok(categories);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateCategorySchema.parse(body);

    const category = await createCategoryUseCase.execute(ctx, dto);
    return created(category);
  } catch (error) {
    return errorResponse(error);
  }
}
