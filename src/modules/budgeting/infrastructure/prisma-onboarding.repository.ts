import type { Category } from "@prisma/client";
import type { OnboardingPresetDefinition } from "@/modules/budgeting/domain/onboarding-templates";
import type {
  OnboardingRepository,
  SeededCategoryEntity,
  SeedPresetCategoriesResult,
} from "@/modules/budgeting/domain/onboarding.repository";
import { prisma } from "@/shared/db/prisma";

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function mapCategory(row: Category): SeededCategoryEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    type: row.type,
    incomeClass: row.incomeClass,
    parentId: row.parentId,
    name: row.name,
    description: row.description,
    isSinkingFund: row.isSinkingFund,
    isActive: row.isActive,
  };
}

export class PrismaOnboardingRepository implements OnboardingRepository {
  public async seedPresetCategories(
    householdId: string,
    preset: OnboardingPresetDefinition,
  ): Promise<SeedPresetCategoriesResult> {
    return prisma.$transaction(async (tx) => {
      const existingRows = await tx.category.findMany({
        where: { householdId },
      });

      const incomeMap = new Map<string, Category>();
      const mainExpenseMap = new Map<string, Category>();
      const subExpenseMap = new Map<string, Category>();

      for (const row of existingRows) {
        if (row.type === "INCOME" && row.parentId === null) {
          incomeMap.set(normalizeKey(row.name), row);
        } else if (row.type === "EXPENSE" && row.parentId === null) {
          mainExpenseMap.set(normalizeKey(row.name), row);
        } else if (row.type === "EXPENSE" && row.parentId !== null) {
          subExpenseMap.set(`${row.parentId}:${normalizeKey(row.name)}`, row);
        }
      }

      let createdCount = 0;
      let skippedCount = 0;
      const resultCategories: SeededCategoryEntity[] = [];

      // 1. Seed Income Categories (ACTIVE / PASSIVE)
      for (const item of preset.incomeCategories) {
        const key = normalizeKey(item.name);
        const existing = incomeMap.get(key);

        if (existing) {
          skippedCount += 1;
          resultCategories.push(mapCategory(existing));
          continue;
        }

        const created = await tx.category.create({
          data: {
            householdId,
            type: "INCOME",
            incomeClass: item.incomeClass,
            parentId: null,
            name: item.name,
            description: item.description ?? null,
            isSinkingFund: false,
            isActive: true,
          },
        });

        incomeMap.set(key, created);
        createdCount += 1;
        resultCategories.push(mapCategory(created));
      }

      // 2. Seed 2-Level Expense Categories (Main + Sub-Category)
      for (const group of preset.expenseGroups) {
        const mainKey = normalizeKey(group.name);
        let mainCategory = mainExpenseMap.get(mainKey);

        if (mainCategory) {
          skippedCount += 1;
        } else {
          mainCategory = await tx.category.create({
            data: {
              householdId,
              type: "EXPENSE",
              incomeClass: null,
              parentId: null,
              name: group.name,
              description: group.description ?? null,
              isSinkingFund: false,
              isActive: true,
            },
          });
          mainExpenseMap.set(mainKey, mainCategory);
          createdCount += 1;
        }

        resultCategories.push(mapCategory(mainCategory));

        for (const sub of group.children) {
          const subKey = `${mainCategory.id}:${normalizeKey(sub.name)}`;
          const existingSub = subExpenseMap.get(subKey);

          if (existingSub) {
            skippedCount += 1;
            resultCategories.push(mapCategory(existingSub));
            continue;
          }

          const createdSub = await tx.category.create({
            data: {
              householdId,
              type: "EXPENSE",
              incomeClass: null,
              parentId: mainCategory.id,
              name: sub.name,
              description: sub.description ?? null,
              isSinkingFund: sub.isSinkingFund ?? false,
              isActive: true,
            },
          });

          subExpenseMap.set(subKey, createdSub);
          createdCount += 1;
          resultCategories.push(mapCategory(createdSub));
        }
      }

      return {
        createdCount,
        skippedCount,
        categories: resultCategories,
      };
    });
  }
}

export const onboardingRepository = new PrismaOnboardingRepository();
