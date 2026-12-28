import { describe, expect, it, vi } from "vitest";
import { ApplyOnboardingTemplateUseCase } from "@/modules/budgeting/application/apply-onboarding-template.usecase";
import {
  countPresetCategories,
  getOnboardingPreset,
  listOnboardingPresets,
  ONBOARDING_PRESET_KEYS,
} from "@/modules/budgeting/domain/onboarding-templates";
import type { OnboardingRepository } from "@/modules/budgeting/domain/onboarding.repository";
import { ApplyOnboardingTemplateSchema } from "@/modules/budgeting/interface/onboarding.dto";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError } from "@/shared/domain/errors";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

describe("Onboarding Preset Templates (domain unit)", () => {
  it("defines all three family presets with ACTIVE/PASSIVE income and 2-level expense hierarchies", () => {
    const presets = listOnboardingPresets();
    expect(presets.map((p) => p.key)).toEqual([...ONBOARDING_PRESET_KEYS]);

    for (const preset of presets) {
      const incomeClasses = new Set(
        preset.incomeCategories.map((c) => c.incomeClass),
      );
      expect(incomeClasses.has("ACTIVE")).toBe(true);
      expect(incomeClasses.has("PASSIVE")).toBe(true);

      // Zero duplicate income or main expense group names
      const incomeNames = preset.incomeCategories.map((c) =>
        c.name.toLowerCase(),
      );
      expect(new Set(incomeNames).size).toBe(incomeNames.length);

      const mainNames = preset.expenseGroups.map((g) => g.name.toLowerCase());
      expect(new Set(mainNames).size).toBe(mainNames.length);

      // Every main group has at least one unique sub-category
      for (const group of preset.expenseGroups) {
        expect(group.children.length).toBeGreaterThan(0);
        const subNames = group.children.map((c) => c.name.toLowerCase());
        expect(new Set(subNames).size).toBe(subNames.length);
      }
    }
  });

  it("differentiates Newlywed/Couple, Family with Children, and Sandwich Generation presets accurately", () => {
    const newlywed = getOnboardingPreset("NEWLYWED_COUPLE");
    const family = getOnboardingPreset("FAMILY_WITH_CHILDREN");
    const sandwich = getOnboardingPreset("SANDWICH_GENERATION");

    const newlywedGroups = newlywed.expenseGroups.map((g) => g.name);
    expect(newlywedGroups).toEqual([
      "Needs",
      "Bills / Installments",
      "Occasional Expense",
      "Wants",
      "Savings",
    ]);
    expect(newlywedGroups).not.toContain("Child Care & Education");
    expect(newlywedGroups).not.toContain("Family Support");

    const familyGroups = family.expenseGroups.map((g) => g.name);
    expect(familyGroups).toContain("Child Care & Education");
    expect(familyGroups).not.toContain("Family Support");

    const sandwichGroups = sandwich.expenseGroups.map((g) => g.name);
    expect(sandwichGroups).toContain("Child Care & Education");
    expect(sandwichGroups).toContain("Family Support");

    const familySupport = sandwich.expenseGroups.find(
      (g) => g.name === "Family Support",
    );
    expect(familySupport?.children.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "Parents Allowance",
        "Parents Insurance / BPJS",
        "Sibling Allowance",
        "Family Tuition / Housing",
      ]),
    );

    expect(countPresetCategories(sandwich).totalCount).toBeGreaterThan(
      countPresetCategories(family).totalCount,
    );
    expect(countPresetCategories(family).totalCount).toBeGreaterThan(
      countPresetCategories(newlywed).totalCount,
    );
  });

  it("validates preset input via Zod schema and rejects unknown presets", () => {
    expect(
      ApplyOnboardingTemplateSchema.parse({ preset: "SANDWICH_GENERATION" }),
    ).toEqual({ preset: "SANDWICH_GENERATION" });

    expect(
      ApplyOnboardingTemplateSchema.safeParse({ preset: "UNKNOWN_PRESET" })
        .success,
    ).toBe(false);
  });
});

describe("ApplyOnboardingTemplateUseCase (unit)", () => {
  it("enforces Owner-only execution and delegates seeding scoped to ctx.householdId", async () => {
    const repo: OnboardingRepository = {
      seedPresetCategories: vi.fn().mockResolvedValue({
        createdCount: 29,
        skippedCount: 0,
        categories: [
          {
            id: "cat_1",
            householdId: "hh_a",
            type: "INCOME",
            incomeClass: "ACTIVE",
            parentId: null,
            name: "Salary",
            description: "Monthly salary or wages",
            isSinkingFund: false,
            isActive: true,
          },
        ],
      }),
    };

    const useCase = new ApplyOnboardingTemplateUseCase(repo);

    // MEMBER is forbidden
    await expect(
      useCase.execute(
        makeContext({ memberId: "spouse_a", role: "MEMBER" }),
        { preset: "NEWLYWED_COUPLE" },
      ),
    ).rejects.toThrow(ForbiddenError);
    expect(repo.seedPresetCategories).not.toHaveBeenCalled();

    // OWNER succeeds
    const result = await useCase.execute(makeContext(), {
      preset: "NEWLYWED_COUPLE",
    });

    expect(repo.seedPresetCategories).toHaveBeenCalledWith(
      "hh_a",
      getOnboardingPreset("NEWLYWED_COUPLE"),
    );
    expect(result.preset).toBe("NEWLYWED_COUPLE");
    expect(result.presetLabel).toBe("Newlywed / Couple");
    expect(result.createdCount).toBe(29);
    expect(result.skippedCount).toBe(0);
    expect(result.totalCategories).toBe(1);
  });
});
