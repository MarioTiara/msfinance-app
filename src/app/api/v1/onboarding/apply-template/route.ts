import { ApplyOnboardingTemplateUseCase } from "@/modules/budgeting/application/apply-onboarding-template.usecase";
import { onboardingRepository } from "@/modules/budgeting/infrastructure/prisma-onboarding.repository";
import { ApplyOnboardingTemplateSchema } from "@/modules/budgeting/interface/onboarding.dto";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { errorResponse, ok } from "@/shared/http/response";

const applyOnboardingTemplateUseCase = new ApplyOnboardingTemplateUseCase(
  onboardingRepository,
);

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = ApplyOnboardingTemplateSchema.parse(body);

    const result = await applyOnboardingTemplateUseCase.execute(ctx, dto);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
