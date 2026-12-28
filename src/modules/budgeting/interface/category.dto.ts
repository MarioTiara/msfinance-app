import { z } from "zod";
import {
  CATEGORY_TYPES,
  INCOME_CLASSES,
  type CategoryEntity,
  type CategoryType,
  type IncomeClass,
} from "@/modules/budgeting/domain/category.entity";

export const CreateCategorySchema = z.object({
  type: z.enum(CATEGORY_TYPES),
  incomeClass: z.enum(INCOME_CLASSES).nullable().optional().default(null),
  parentId: z.string().trim().min(1).nullable().optional().default(null),
  name: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters")
    .max(100, "Category name must be at most 100 characters"),
  description: z
    .string()
    .trim()
    .max(255, "Description must be at most 255 characters")
    .nullable()
    .optional()
    .default(null),
  isSinkingFund: z.boolean().optional().default(false),
});

export type CreateCategoryDto = z.infer<typeof CreateCategorySchema>;

export const UpdateCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Category name must be at least 2 characters")
      .max(100, "Category name must be at most 100 characters")
      .optional(),
    description: z
      .string()
      .trim()
      .max(255, "Description must be at most 255 characters")
      .nullable()
      .optional(),
    incomeClass: z.enum(INCOME_CLASSES).nullable().optional(),
    isSinkingFund: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.incomeClass !== undefined ||
      data.isSinkingFund !== undefined ||
      data.isActive !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateCategoryDto = z.infer<typeof UpdateCategorySchema>;

export const ListCategoriesQuerySchema = z.object({
  type: z.enum(CATEGORY_TYPES).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  parentId: z
    .string()
    .trim()
    .optional()
    .transform((value): string | null | undefined => {
      if (value === undefined || value === "") {
        return undefined;
      }
      if (value === "null") {
        return null;
      }
      return value;
    }),
});

export type ListCategoriesQueryDto = z.infer<typeof ListCategoriesQuerySchema>;

export interface CategoryDto {
  id: string;
  householdId: string;
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parentId: string | null;
  name: string;
  description: string | null;
  isSinkingFund: boolean;
  isActive: boolean;
  isHierarchyContextOnly: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchiveCategoryResponseDto {
  category: CategoryDto;
  archivedChildrenCount: number;
}

export function toCategoryDto(
  entity: CategoryEntity,
  options?: { isHierarchyContextOnly?: boolean },
): CategoryDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    type: entity.type,
    incomeClass: entity.incomeClass,
    parentId: entity.parentId,
    name: entity.name,
    description: entity.description,
    isSinkingFund: entity.isSinkingFund,
    isActive: entity.isActive,
    isHierarchyContextOnly: options?.isHierarchyContextOnly ?? false,
    archivedAt: entity.archivedAt?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}
