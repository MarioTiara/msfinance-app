import { RunBillRemindersCronUseCase } from "@/modules/analytics/application/run-bill-reminders-cron.usecase";
import { emailSender } from "@/modules/analytics/infrastructure/email-sender.adapter";
import { notificationRepository } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import { CronNotificationRunSchema } from "@/modules/analytics/interface/notification.dto";
import { requireCronSecret } from "@/shared/auth/cron";
import { errorResponse, ok } from "@/shared/http/response";

const runBillRemindersCronUseCase = new RunBillRemindersCronUseCase(
  notificationRepository,
  emailSender,
);

export async function POST(request: Request) {
  try {
    requireCronSecret(request);

    const { searchParams } = new URL(request.url);
    const queryAsOf = searchParams.get("asOf") ?? undefined;
    const rawText = await request.text();
    const body = rawText.trim().length > 0 ? JSON.parse(rawText) : {};

    const input = CronNotificationRunSchema.parse({
      asOf: body?.asOf ?? queryAsOf,
    });

    const summary = await runBillRemindersCronUseCase.execute(
      input.asOf ?? new Date(),
    );
    return ok(summary);
  } catch (error) {
    return errorResponse(error);
  }
}
