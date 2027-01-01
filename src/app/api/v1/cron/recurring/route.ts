import { RunRecurringCronUseCase } from "@/modules/analytics/application/run-recurring-cron.usecase";
import { recurringRuleRepository } from "@/modules/analytics/infrastructure/prisma-recurring.repository";
import { CronRecurringRunSchema } from "@/modules/analytics/interface/recurring.dto";
import { requireCronSecret } from "@/shared/auth/cron";
import { errorResponse, ok } from "@/shared/http/response";

const runRecurringCronUseCase = new RunRecurringCronUseCase(
  recurringRuleRepository,
);

export async function POST(request: Request) {
  try {
    requireCronSecret(request);

    const { searchParams } = new URL(request.url);
    const queryAsOf = searchParams.get("asOf") ?? undefined;
    const rawText = await request.text();
    const body = rawText.trim().length > 0 ? JSON.parse(rawText) : {};

    const input = CronRecurringRunSchema.parse({
      asOf: body?.asOf ?? queryAsOf,
    });

    const summary = await runRecurringCronUseCase.execute(
      input.asOf ?? new Date(),
    );
    return ok(summary);
  } catch (error) {
    return errorResponse(error);
  }
}
