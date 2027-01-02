import { emailSender } from "@/modules/analytics/infrastructure/email-sender.adapter";
import { DeleteTransactionUseCase } from "@/modules/ledger/application/delete-transaction.usecase";
import { GetTransactionUseCase } from "@/modules/ledger/application/query-transactions.usecase";
import { UpdateTransactionUseCase } from "@/modules/ledger/application/update-transaction.usecase";
import { ledgerRepository } from "@/modules/ledger/infrastructure/prisma-ledger.repository";
import { UpdateTransactionSchema } from "@/modules/ledger/interface/transaction.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const getTransactionUseCase = new GetTransactionUseCase(ledgerRepository);
const updateTransactionUseCase = new UpdateTransactionUseCase(
  ledgerRepository,
  emailSender,
);
const deleteTransactionUseCase = new DeleteTransactionUseCase(ledgerRepository);

interface TransactionRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: TransactionRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const tx = await getTransactionUseCase.execute(ctx, id);
    return ok(tx);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: TransactionRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateTransactionSchema.parse(body);

    const updated = await updateTransactionUseCase.execute(ctx, id, dto);
    return ok(updated);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: TransactionRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const result = await deleteTransactionUseCase.execute(ctx, id);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
