import {
  validateNewCategoryRules,
  validateUpdateCategoryRules,
} from "@/modules/budgeting/domain/category.entity";
import type { CategoryRepository } from "@/modules/budgeting/domain/category.repository";
import {
  toCategoryDto,
  type ArchiveCategoryResponseDto,
  type CategoryDto,
  type CreateCategoryDto,
  type ListCategoriesQueryDto,
  type UpdateCategoryDto,
} from "@/modules/budgeting/interface/category.dto";
import {
  assertCategoryAccess,
  getAllowedCategoryIds,
  requireMenuAccess,
  requireUnrestrictedBudgetWrite,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

export class ListCategoriesUseCase {
  constructor(private readonly categoryRepository: CategoryRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListCategoriesQueryDto,
  ): Promise<CategoryDto[]> {
    const allowedCategoryIds = getAllowedCategoryIds(ctx);

    if (allowedCategoryIds === null) {
      const categories = await this.categoryRepository.list(ctx.householdId, {
        type: query?.type,
        includeArchived: query?.includeArchived ?? false,
        parentId: query?.parentId,
      });

      return categories.map((category) => toCategoryDto(category));
    }

    if (allowedCategoryIds.length === 0) {
      return [];
    }

    const allowedCategories = await this.categoryRepository.list(
      ctx.householdId,
      {
        type: query?.type,
        includeArchived: query?.includeArchived ?? false,
        parentId: query?.parentId,
        ids: allowedCategoryIds,
      },
    );

    const allowedIdSet = new Set(allowedCategoryIds);
    const missingParentIds = Array.from(
      new Set(
        allowedCategories
          .map((c) => c.parentId)
          .filter(
            (parentId): parentId is string =>
              parentId !== null && !allowedIdSet.has(parentId),
          ),
      ),
    );

    const contextParents =
      missingParentIds.length > 0 && query?.parentId === undefined
        ? await this.categoryRepository.findByIds(
            ctx.householdId,
            missingParentIds,
          )
        : [];

    const visibleParents = contextParents.filter(
      (parent) => (query?.includeArchived ?? false) || parent.isActive,
    );

    return [
      ...visibleParents.map((parent) =>
        toCategoryDto(parent, { isHierarchyContextOnly: true }),
      ),
      ...allowedCategories.map((category) =>
        toCategoryDto(category, { isHierarchyContextOnly: false }),
      ),
    ];
  }
}

export class GetCategoryUseCase {
  constructor(private readonly categoryRepository: CategoryRepository) {}

  public async execute(
    ctx: TenantContext,
    categoryId: string,
  ): Promise<CategoryDto> {
    const category = await this.categoryRepository.findById(
      ctx.householdId,
      categoryId,
    );
    if (!category) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }

    assertCategoryAccess(ctx, category.id);

    return toCategoryDto(category);
  }
}

export class CreateCategoryUseCase {
  constructor(private readonly categoryRepository: CategoryRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateCategoryDto,
  ): Promise<CategoryDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);

    const parent =
      input.parentId !== null
        ? await this.categoryRepository.findById(
            ctx.householdId,
            input.parentId,
          )
        : null;

    validateNewCategoryRules({
      type: input.type,
      incomeClass: input.incomeClass,
      parent,
      parentId: input.parentId,
      isSinkingFund: input.isSinkingFund,
    });

    const trimmedName = input.name.trim();
    const duplicate = await this.categoryRepository.findDuplicate(
      ctx.householdId,
      input.type,
      trimmedName,
      input.parentId,
    );
    if (duplicate) {
      throw new ConflictError(
        `Category "${trimmedName}" already exists`,
        "CATEGORY_ALREADY_EXISTS",
      );
    }

    const created = await this.categoryRepository.create(ctx.householdId, {
      type: input.type,
      incomeClass: input.incomeClass,
      parentId: input.parentId,
      name: trimmedName,
      description: input.description,
      isSinkingFund: input.isSinkingFund,
    });

    return toCategoryDto(created);
  }
}

export class UpdateCategoryUseCase {
  constructor(private readonly categoryRepository: CategoryRepository) {}

  public async execute(
    ctx: TenantContext,
    categoryId: string,
    input: UpdateCategoryDto,
  ): Promise<CategoryDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);

    const existing = await this.categoryRepository.findById(
      ctx.householdId,
      categoryId,
    );
    if (!existing) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }

    validateUpdateCategoryRules({
      existing,
      incomeClass: input.incomeClass,
      isSinkingFund: input.isSinkingFund,
    });

    if (input.isActive === true && existing.parentId !== null) {
      const parent = await this.categoryRepository.findById(
        ctx.householdId,
        existing.parentId,
      );
      if (parent && !parent.isActive) {
        throw new ValidationError(
          "Cannot restore a sub-category while its parent category is archived",
          [],
          "PARENT_CATEGORY_ARCHIVED",
        );
      }
    }

    const trimmedName = input.name?.trim();
    if (trimmedName !== undefined) {
      const duplicate = await this.categoryRepository.findDuplicate(
        ctx.householdId,
        existing.type,
        trimmedName,
        existing.parentId,
        existing.id,
      );
      if (duplicate) {
        throw new ConflictError(
          `Category "${trimmedName}" already exists`,
          "CATEGORY_ALREADY_EXISTS",
        );
      }
    }

    let archivedAt: Date | null | undefined;
    if (input.isActive === false && existing.isActive) {
      archivedAt = new Date();
    } else if (input.isActive === true) {
      archivedAt = null;
    }

    const updated = await this.categoryRepository.update(
      ctx.householdId,
      categoryId,
      {
        name: trimmedName,
        description: input.description,
        incomeClass: input.incomeClass,
        isSinkingFund: input.isSinkingFund,
        isActive: input.isActive,
        archivedAt,
      },
    );

    if (!updated) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }

    return toCategoryDto(updated);
  }
}

export class ArchiveCategoryUseCase {
  constructor(private readonly categoryRepository: CategoryRepository) {}

  public async execute(
    ctx: TenantContext,
    categoryId: string,
  ): Promise<ArchiveCategoryResponseDto> {
    requireMenuAccess(ctx, "budgets");
    requireUnrestrictedBudgetWrite(ctx);

    const existing = await this.categoryRepository.findById(
      ctx.householdId,
      categoryId,
    );
    if (!existing) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }

    if (!existing.isActive) {
      return {
        category: toCategoryDto(existing),
        archivedChildrenCount: 0,
      };
    }

    const result = await this.categoryRepository.softArchive(
      ctx.householdId,
      categoryId,
      new Date(),
    );
    if (!result) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }

    return {
      category: toCategoryDto(result.category),
      archivedChildrenCount: result.archivedChildrenCount,
    };
  }
}
