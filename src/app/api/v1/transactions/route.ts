import { emailSender } from "@/modules/analytics/infrastructure/email-sender.adapter";
import {
  ListTransactionsUseCase,
} from "@/modules/ledger/application/query-transactions.usecase";
import { RecordTransactionUseCase } from "@/modules/ledger/application/record-transaction.usecase";
import { ledgerRepository } from "@/modules/ledger/infrastructure/prisma-ledger.repository";
import {
  CreateTransactionSchema,
  ListTransactionsQuerySchema,
} from "@/modules/ledger/interface/transaction.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { created, errorResponse, ok } from "@/shared/http/response";

const listTransactionsUseCase = new ListTransactionsUseCase(ledgerRepository);
const recordTransactionUseCase = new RecordTransactionUseCase(
  ledgerRepository,
  emailSender,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListTransactionsQuerySchema.parse({
      periodYm: url.searchParams.get("periodYm") ?? undefined,
      type: url.searchParams.get("type") ?? undefined,
      categoryId: url.searchParams.get("categoryId") ?? undefined,
      accountId: url.searchParams.get("accountId") ?? undefined,
      memberId: url.searchParams.get("memberId") ?? undefined,
      eventBudgetId: url.searchParams.get("eventBudgetId") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    const result = await listTransactionsUseCase.execute(ctx, query);
    return ok(result.items, { meta: result.meta });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateTransactionSchema.parse(body);

    const result = await recordTransactionUseCase.execute(ctx, dto);
    return created(result);
  } catch (error) {
    return errorResponse(error);
  }
}
