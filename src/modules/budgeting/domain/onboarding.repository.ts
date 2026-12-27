import type {
  CategoryType,
  IncomeClass,
  OnboardingPresetDefinition,
} from "./onboarding-templates";

export interface SeededCategoryEntity {
  id: string;
  householdId: string;
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parentId: string | null;
  name: string;
  description: string | null;
  isSinkingFund: boolean;
  isActive: boolean;
}

export interface SeedPresetCategoriesResult {
  createdCount: number;
  skippedCount: number;
  categories: SeededCategoryEntity[];
}

export interface OnboardingRepository {
  seedPresetCategories(
    householdId: string,
    preset: OnboardingPresetDefinition,
  ): Promise<SeedPresetCategoriesResult>;
}
