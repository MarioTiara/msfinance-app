import {
  CreateAccountUseCase,
  ListAccountsUseCase,
} from "@/modules/budgeting/application/account.usecases";
import { accountRepository } from "@/modules/budgeting/infrastructure/prisma-account.repository";
import {
  CreateAccountSchema,
  ListAccountsQuerySchema,
} from "@/modules/budgeting/interface/account.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { created, errorResponse, ok } from "@/shared/http/response";

const listAccountsUseCase = new ListAccountsUseCase(accountRepository);
const createAccountUseCase = new CreateAccountUseCase(
  accountRepository,
  accountRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListAccountsQuerySchema.parse({
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
      type: url.searchParams.get("type") ?? undefined,
    });

    const accounts = await listAccountsUseCase.execute(ctx, query);
    return ok(accounts);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateAccountSchema.parse(body);

    const account = await createAccountUseCase.execute(ctx, dto);
    return created(account);
  } catch (error) {
    return errorResponse(error);
  }
}
