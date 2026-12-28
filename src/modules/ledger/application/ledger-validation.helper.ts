import {
  isAccountVisibleToMember,
  type AccountEntity,
} from "@/modules/budgeting/domain/account.entity";
import {
  validateNewCategoryRules,
  type CategoryEntity,
  type CategoryType,
} from "@/modules/budgeting/domain/category.entity";
import type { LedgerUnitOfWork } from "@/modules/ledger/domain/ledger.repository";
import type { CoreTransactionType } from "@/modules/ledger/domain/transaction.entity";
import type { QuickAddCategoryDto } from "@/modules/ledger/interface/transaction.dto";
import { getVisibleMemberIds } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

export async function requireUsableAccount(
  uow: LedgerUnitOfWork,
  ctx: TenantContext,
  accountId: string,
): Promise<AccountEntity> {
  const account = await uow.findAccountById(ctx.householdId, accountId);
  if (!account) {
    throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
  }

  if (!account.isActive) {
    throw new ValidationError(
      `Account "${account.name}" is archived and cannot be used for transactions`,
      [{ field: "accountId", message: "Account is archived" }],
      "ACCOUNT_ARCHIVED",
    );
  }

  if (!isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))) {
    throw new ForbiddenError(
      "You do not have permission to use this personal account",
      "ACCOUNT_VISIBILITY_DENIED",
    );
  }

  return account;
}

export async function requireValidCategoryForType(
  uow: LedgerUnitOfWork,
  householdId: string,
  categoryId: string,
  expectedType: CategoryType,
): Promise<CategoryEntity> {
  const category = await uow.findCategoryById(householdId, categoryId);
  if (!category) {
    throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
  }

  if (!category.isActive) {
    throw new ValidationError(
      `Category "${category.name}" is archived and cannot be used for new transactions`,
      [{ field: "categoryId", message: "Category is archived" }],
      "CATEGORY_ARCHIVED",
    );
  }

  if (category.type !== expectedType) {
    throw new ValidationError(
      `Category "${category.name}" must be of type ${expectedType}`,
      [
        {
          field: "categoryId",
          message: `Expected ${expectedType} category`,
        },
      ],
      "CATEGORY_TYPE_MISMATCH",
    );
  }

  return category;
}

export async function createQuickAddCategory(
  uow: LedgerUnitOfWork,
  householdId: string,
  txType: CoreTransactionType,
  quickAdd: QuickAddCategoryDto,
): Promise<CategoryEntity> {
  if (txType === "TRANSFER" || txType === "ADJUSTMENT") {
    throw new ValidationError(
      `quickAddCategory is not supported for ${txType} transactions`,
      [{ field: "quickAddCategory", message: "Not supported for this type" }],
    );
  }

  const expectedCategoryType: CategoryType =
    txType === "INCOME" ? "INCOME" : "EXPENSE";
  const resolvedType = quickAdd.type ?? expectedCategoryType;

  if (resolvedType !== expectedCategoryType) {
    throw new ValidationError(
      `Quick-add category type must be ${expectedCategoryType} for ${txType} transactions`,
      [
        {
          field: "quickAddCategory.type",
          message: `Expected ${expectedCategoryType}`,
        },
      ],
      "CATEGORY_TYPE_MISMATCH",
    );
  }

  const parent =
    quickAdd.parentId !== null
      ? await uow.findCategoryById(householdId, quickAdd.parentId)
      : null;

  validateNewCategoryRules({
    type: resolvedType,
    incomeClass: quickAdd.incomeClass,
    parent,
    parentId: quickAdd.parentId,
    isSinkingFund: quickAdd.isSinkingFund,
  });

  const trimmedName = quickAdd.name.trim();
  const duplicate = await uow.findDuplicateCategory(
    householdId,
    resolvedType,
    trimmedName,
    quickAdd.parentId,
  );
  if (duplicate) {
    throw new ConflictError(
      `Category "${trimmedName}" already exists`,
      "CATEGORY_ALREADY_EXISTS",
    );
  }

  return uow.createCategory(householdId, {
    type: resolvedType,
    incomeClass: quickAdd.incomeClass,
    parentId: quickAdd.parentId,
    name: trimmedName,
    description: quickAdd.description,
    isSinkingFund: quickAdd.isSinkingFund,
  });
}
