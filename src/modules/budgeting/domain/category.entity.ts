import { ValidationError } from "@/shared/domain/errors";

export const CATEGORY_TYPES = ["INCOME", "EXPENSE"] as const;
export type CategoryType = (typeof CATEGORY_TYPES)[number];

export const INCOME_CLASSES = ["ACTIVE", "PASSIVE"] as const;
export type IncomeClass = (typeof INCOME_CLASSES)[number];

export interface CategoryEntity {
  id: string;
  householdId: string;
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parentId: string | null;
  name: string;
  description: string | null;
  isSinkingFund: boolean;
  isActive: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ValidateNewCategoryInput {
  type: CategoryType;
  incomeClass: IncomeClass | null;
  parent: CategoryEntity | null;
  parentId: string | null;
  isSinkingFund: boolean;
}

export function validateNewCategoryRules(input: ValidateNewCategoryInput): void {
  if (input.type === "INCOME") {
    if (!input.incomeClass) {
      throw new ValidationError(
        "Income categories require an incomeClass (ACTIVE or PASSIVE)",
        [{ field: "incomeClass", message: "Required for INCOME categories" }],
      );
    }

    if (input.parentId !== null) {
      throw new ValidationError(
        "Income categories cannot have a parent category",
        [{ field: "parentId", message: "Must be null for INCOME categories" }],
      );
    }

    if (input.isSinkingFund) {
      throw new ValidationError(
        "Income categories cannot be marked as a sinking fund",
        [
          {
            field: "isSinkingFund",
            message: "Only EXPENSE categories can be sinking funds",
          },
        ],
      );
    }

    return;
  }

  // EXPENSE category rules
  if (input.incomeClass !== null) {
    throw new ValidationError(
      "Expense categories cannot specify incomeClass",
      [{ field: "incomeClass", message: "Must be null for EXPENSE categories" }],
    );
  }

  if (input.parentId !== null) {
    if (!input.parent) {
      throw new ValidationError(
        "Parent category does not exist in your household",
        [{ field: "parentId", message: "Parent category not found" }],
        "PARENT_CATEGORY_NOT_FOUND",
      );
    }

    if (input.parent.type !== "EXPENSE") {
      throw new ValidationError(
        "Expense sub-category parent must be an EXPENSE category",
        [{ field: "parentId", message: "Parent must be an EXPENSE category" }],
      );
    }

    if (input.parent.parentId !== null) {
      throw new ValidationError(
        "Expense categories support at most 2 levels (Main and Sub-Category)",
        [
          {
            field: "parentId",
            message: "Cannot nest a category under a sub-category",
          },
        ],
        "MAX_CATEGORY_DEPTH_EXCEEDED",
      );
    }

    if (!input.parent.isActive) {
      throw new ValidationError(
        "Cannot create a sub-category under an archived parent category",
        [{ field: "parentId", message: "Parent category is archived" }],
        "PARENT_CATEGORY_ARCHIVED",
      );
    }
  }
}

export interface ValidateUpdateCategoryInput {
  existing: CategoryEntity;
  incomeClass?: IncomeClass | null;
  isSinkingFund?: boolean;
}

export function validateUpdateCategoryRules(
  input: ValidateUpdateCategoryInput,
): void {
  const nextIncomeClass =
    input.incomeClass !== undefined
      ? input.incomeClass
      : input.existing.incomeClass;
  const nextIsSinkingFund =
    input.isSinkingFund !== undefined
      ? input.isSinkingFund
      : input.existing.isSinkingFund;

  if (input.existing.type === "INCOME") {
    if (!nextIncomeClass) {
      throw new ValidationError(
        "Income categories require an incomeClass (ACTIVE or PASSIVE)",
        [{ field: "incomeClass", message: "Required for INCOME categories" }],
      );
    }
    if (nextIsSinkingFund) {
      throw new ValidationError(
        "Income categories cannot be marked as a sinking fund",
        [
          {
            field: "isSinkingFund",
            message: "Only EXPENSE categories can be sinking funds",
          },
        ],
      );
    }
    return;
  }

  if (nextIncomeClass !== null) {
    throw new ValidationError(
      "Expense categories cannot specify incomeClass",
      [{ field: "incomeClass", message: "Must be null for EXPENSE categories" }],
    );
  }
}
