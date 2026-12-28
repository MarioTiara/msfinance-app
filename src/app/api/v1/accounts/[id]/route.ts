import {
  ArchiveAccountUseCase,
  GetAccountUseCase,
  UpdateAccountUseCase,
} from "@/modules/budgeting/application/account.usecases";
import { accountRepository } from "@/modules/budgeting/infrastructure/prisma-account.repository";
import { UpdateAccountSchema } from "@/modules/budgeting/interface/account.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getAccountUseCase = new GetAccountUseCase(accountRepository);
const updateAccountUseCase = new UpdateAccountUseCase(
  accountRepository,
  accountRepository,
);
const archiveAccountUseCase = new ArchiveAccountUseCase(accountRepository);

interface AccountRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: AccountRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const account = await getAccountUseCase.execute(ctx, id);
    return ok(account);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: AccountRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateAccountSchema.parse(body);

    const account = await updateAccountUseCase.execute(ctx, id, dto);
    return ok(account);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: AccountRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const account = await archiveAccountUseCase.execute(ctx, id);
    return ok(account);
  } catch (error) {
    return errorResponse(error);
  }
}
