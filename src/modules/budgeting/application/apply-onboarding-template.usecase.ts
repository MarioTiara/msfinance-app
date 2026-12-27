import { getOnboardingPreset } from "@/modules/budgeting/domain/onboarding-templates";
import type { OnboardingRepository } from "@/modules/budgeting/domain/onboarding.repository";
import type {
  ApplyOnboardingTemplateDto,
  ApplyOnboardingTemplateResponseDto,
} from "@/modules/budgeting/interface/onboarding.dto";
import { requireOwner } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";

export class ApplyOnboardingTemplateUseCase {
  constructor(private readonly onboardingRepository: OnboardingRepository) {}

  public async execute(
    ctx: TenantContext,
    input: ApplyOnboardingTemplateDto,
  ): Promise<ApplyOnboardingTemplateResponseDto> {
    requireOwner(ctx);

    const preset = getOnboardingPreset(input.preset);
    const result = await this.onboardingRepository.seedPresetCategories(
      ctx.householdId,
      preset,
    );

    return {
      preset: preset.key,
      presetLabel: preset.label,
      createdCount: result.createdCount,
      skippedCount: result.skippedCount,
      totalCategories: result.categories.length,
      categories: result.categories,
    };
  }
}
