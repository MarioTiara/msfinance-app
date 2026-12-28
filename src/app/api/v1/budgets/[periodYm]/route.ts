import {
  GetMonthlyBudgetUseCase,
  PutMonthlyBudgetUseCase,
} from "@/modules/budgeting/application/monthly-budget.usecases";
import { monthlyBudgetRepository } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import { PutMonthlyBudgetSchema } from "@/modules/budgeting/interface/monthly-budget.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getMonthlyBudgetUseCase = new GetMonthlyBudgetUseCase(
  monthlyBudgetRepository,
);
const putMonthlyBudgetUseCase = new PutMonthlyBudgetUseCase(
  monthlyBudgetRepository,
);

interface MonthlyBudgetRouteContext {
  params: Promise<{ periodYm: string }>;
}

export async function GET(
  request: Request,
  context: MonthlyBudgetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { periodYm } = await context.params;

    const result = await getMonthlyBudgetUseCase.execute(ctx, periodYm);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(
  request: Request,
  context: MonthlyBudgetRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { periodYm } = await context.params;
    const body: unknown = await request.json();
    const dto = PutMonthlyBudgetSchema.parse(body);

    const result = await putMonthlyBudgetUseCase.execute(ctx, periodYm, dto);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
