import type { Category } from "@prisma/client";
import type {
  CategoryEntity,
  CategoryType,
} from "@/modules/budgeting/domain/category.entity";
import type {
  CategoryRepository,
  CreateCategoryRepositoryInput,
  ListCategoriesFilter,
  SoftArchiveCategoryResult,
  UpdateCategoryRepositoryInput,
} from "@/modules/budgeting/domain/category.repository";
import { prisma } from "@/shared/db/prisma";

function mapCategory(row: Category): CategoryEntity {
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
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaCategoryRepository implements CategoryRepository {
  public async list(
    householdId: string,
    filter?: ListCategoriesFilter,
  ): Promise<CategoryEntity[]> {
    if (filter?.ids !== undefined && filter.ids.length === 0) {
      return [];
    }

    const rows = await prisma.category.findMany({
      where: {
        householdId,
        ...(filter?.type ? { type: filter.type } : {}),
        ...(filter?.includeArchived ? {} : { isActive: true }),
        ...(filter?.parentId !== undefined ? { parentId: filter.parentId } : {}),
        ...(filter?.ids !== undefined ? { id: { in: [...filter.ids] } } : {}),
      },
      orderBy: [{ type: "asc" }, { parentId: "asc" }, { name: "asc" }],
    });

    return rows.map(mapCategory);
  }

  public async findById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null> {
    const row = await prisma.category.findFirst({
      where: {
        id: categoryId,
        householdId,
      },
    });
    return row ? mapCategory(row) : null;
  }

  public async findByIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<CategoryEntity[]> {
    if (categoryIds.length === 0) {
      return [];
    }

    const rows = await prisma.category.findMany({
      where: {
        householdId,
        id: { in: [...categoryIds] },
      },
      orderBy: [{ type: "asc" }, { name: "asc" }],
    });

    return rows.map(mapCategory);
  }

  public async findDuplicate(
    householdId: string,
    type: CategoryType,
    name: string,
    parentId: string | null,
    excludeCategoryId?: string,
  ): Promise<CategoryEntity | null> {
    const row = await prisma.category.findFirst({
      where: {
        householdId,
        type,
        parentId,
        name: {
          equals: name,
          mode: "insensitive",
        },
        ...(excludeCategoryId ? { id: { not: excludeCategoryId } } : {}),
      },
    });
    return row ? mapCategory(row) : null;
  }

  public async create(
    householdId: string,
    input: CreateCategoryRepositoryInput,
  ): Promise<CategoryEntity> {
    const row = await prisma.category.create({
      data: {
        householdId,
        type: input.type,
        incomeClass: input.incomeClass,
        parentId: input.parentId,
        name: input.name,
        description: input.description,
        isSinkingFund: input.isSinkingFund,
        isActive: true,
        archivedAt: null,
      },
    });
    return mapCategory(row);
  }

  public async update(
    householdId: string,
    categoryId: string,
    input: UpdateCategoryRepositoryInput,
  ): Promise<CategoryEntity | null> {
    const result = await prisma.category.updateMany({
      where: {
        id: categoryId,
        householdId,
      },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.incomeClass !== undefined
          ? { incomeClass: input.incomeClass }
          : {}),
        ...(input.isSinkingFund !== undefined
          ? { isSinkingFund: input.isSinkingFund }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.archivedAt !== undefined
          ? { archivedAt: input.archivedAt }
          : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findById(householdId, categoryId);
  }

  public async softArchive(
    householdId: string,
    categoryId: string,
    archivedAt: Date,
  ): Promise<SoftArchiveCategoryResult | null> {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.category.updateMany({
        where: {
          id: categoryId,
          householdId,
        },
        data: {
          isActive: false,
          archivedAt,
        },
      });

      if (updated.count === 0) {
        return null;
      }

      const archivedChildren = await tx.category.updateMany({
        where: {
          householdId,
          parentId: categoryId,
          isActive: true,
        },
        data: {
          isActive: false,
          archivedAt,
        },
      });

      const category = await tx.category.findFirst({
        where: {
          id: categoryId,
          householdId,
        },
      });

      if (!category) {
        return null;
      }

      return {
        category: mapCategory(category),
        archivedChildrenCount: archivedChildren.count,
      };
    });
  }
}

export const categoryRepository = new PrismaCategoryRepository();
