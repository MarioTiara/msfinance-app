import {
  RemoveMonthlyBudgetItemUseCase,
  UpsertMonthlyBudgetItemsUseCase,
} from "@/modules/budgeting/application/monthly-budget.usecases";
import { monthlyBudgetRepository } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import {
  RemoveBudgetItemSchema,
  UpsertBudgetItemsSchema,
} from "@/modules/budgeting/interface/monthly-budget.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const upsertItemsUseCase = new UpsertMonthlyBudgetItemsUseCase(
  monthlyBudgetRepository,
);
const removeItemUseCase = new RemoveMonthlyBudgetItemUseCase(
  monthlyBudgetRepository,
);

interface BudgetItemsRouteContext {
  params: Promise<{ periodYm: string }>;
}

async function handleUpsert(
  request: Request,
  context: BudgetItemsRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { periodYm } = await context.params;
    const body: unknown = await request.json();
    const dto = UpsertBudgetItemsSchema.parse(body);

    const result = await upsertItemsUseCase.execute(ctx, periodYm, dto);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: BudgetItemsRouteContext,
) {
  return handleUpsert(request, context);
}

export async function PUT(request: Request, context: BudgetItemsRouteContext) {
  return handleUpsert(request, context);
}

export async function PATCH(
  request: Request,
  context: BudgetItemsRouteContext,
) {
  return handleUpsert(request, context);
}

export async function DELETE(
  request: Request,
  context: BudgetItemsRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { periodYm } = await context.params;

    const url = new URL(request.url);
    const queryCategoryId = url.searchParams.get("categoryId");

    const dto = queryCategoryId
      ? RemoveBudgetItemSchema.parse({ categoryId: queryCategoryId })
      : RemoveBudgetItemSchema.parse(await request.json());

    const result = await removeItemUseCase.execute(
      ctx,
      periodYm,
      dto.categoryId,
    );
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
