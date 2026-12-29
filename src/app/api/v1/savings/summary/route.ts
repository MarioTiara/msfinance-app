import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { GetSavingsSummaryUseCase } from "@/modules/ledger/application/get-savings-summary.usecase";
import { savingsSummaryRepository } from "@/modules/ledger/infrastructure/prisma-savings-summary.repository";
import { SavingsSummaryQuerySchema } from "@/modules/ledger/interface/savings-summary.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getSavingsSummaryUseCase = new GetSavingsSummaryUseCase(
  savingsSummaryRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = SavingsSummaryQuerySchema.parse({
      periodYm: url.searchParams.get("periodYm") ?? undefined,
      accountId: url.searchParams.get("accountId") ?? undefined,
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
    });

    const summary = await getSavingsSummaryUseCase.execute(ctx, query);
    return ok(summary);
  } catch (error) {
    return errorResponse(error);
  }
}
