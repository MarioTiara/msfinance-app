import type {
  CategoryEntity,
  CategoryType,
  IncomeClass,
} from "./category.entity";

export interface ListCategoriesFilter {
  type?: CategoryType;
  includeArchived?: boolean;
  parentId?: string | null;
  ids?: readonly string[];
}

export interface CreateCategoryRepositoryInput {
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parentId: string | null;
  name: string;
  description: string | null;
  isSinkingFund: boolean;
}

export interface UpdateCategoryRepositoryInput {
  name?: string;
  description?: string | null;
  incomeClass?: IncomeClass | null;
  isSinkingFund?: boolean;
  isActive?: boolean;
  archivedAt?: Date | null;
}

export interface SoftArchiveCategoryResult {
  category: CategoryEntity;
  archivedChildrenCount: number;
}

export interface CategoryRepository {
  list(
    householdId: string,
    filter?: ListCategoriesFilter,
  ): Promise<CategoryEntity[]>;
  findById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null>;
  findByIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<CategoryEntity[]>;
  findDuplicate(
    householdId: string,
    type: CategoryType,
    name: string,
    parentId: string | null,
    excludeCategoryId?: string,
  ): Promise<CategoryEntity | null>;
  create(
    householdId: string,
    input: CreateCategoryRepositoryInput,
  ): Promise<CategoryEntity>;
  update(
    householdId: string,
    categoryId: string,
    input: UpdateCategoryRepositoryInput,
  ): Promise<CategoryEntity | null>;
  softArchive(
    householdId: string,
    categoryId: string,
    archivedAt: Date,
  ): Promise<SoftArchiveCategoryResult | null>;
}
