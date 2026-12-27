import { z } from "zod";
import {
  ONBOARDING_PRESET_KEYS,
  type OnboardingPresetKey,
} from "@/modules/budgeting/domain/onboarding-templates";
import type { SeededCategoryEntity } from "@/modules/budgeting/domain/onboarding.repository";

export const ApplyOnboardingTemplateSchema = z.object({
  preset: z.enum(ONBOARDING_PRESET_KEYS),
});

export type ApplyOnboardingTemplateDto = z.infer<
  typeof ApplyOnboardingTemplateSchema
>;

export interface ApplyOnboardingTemplateResponseDto {
  preset: OnboardingPresetKey;
  presetLabel: string;
  createdCount: number;
  skippedCount: number;
  totalCategories: number;
  categories: SeededCategoryEntity[];
}
