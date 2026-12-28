import { describe, expect, it, vi } from "vitest";
import {
  CreateAccountUseCase,
  type HouseholdMemberChecker,
} from "@/modules/budgeting/application/account.usecases";
import {
  ArchiveCategoryUseCase,
  CreateCategoryUseCase,
} from "@/modules/budgeting/application/category.usecases";
import {
  isAccountVisibleToMember,
  validateNewAccountRules,
  validateUpdateAccountRules,
  type AccountEntity,
} from "@/modules/budgeting/domain/account.entity";
import type { AccountRepository } from "@/modules/budgeting/domain/account.repository";
import {
  validateNewCategoryRules,
  type CategoryEntity,
} from "@/modules/budgeting/domain/category.entity";
import type { CategoryRepository } from "@/modules/budgeting/domain/category.repository";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a", "spouse_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeAccount(overrides?: Partial<AccountEntity>): AccountEntity {
  const now = new Date();
  return {
    id: "acc_1",
    householdId: "hh_a",
    ownerMemberId: "owner_a",
    name: "BCA Main",
    type: "BANK",
    isShared: true,
    isEmergencyFund: false,
    balance: Money.fromString("1000000.00"),
    creditLimit: null,
    availableLimit: null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCategory(overrides?: Partial<CategoryEntity>): CategoryEntity {
  const now = new Date();
  return {
    id: "cat_1",
    householdId: "hh_a",
    type: "EXPENSE",
    incomeClass: null,
    parentId: null,
    name: "Needs",
    description: null,
    isSinkingFund: false,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Account domain rules (unit)", () => {
  it("validates CREDIT_CARD limits and defaults availableLimit to creditLimit", () => {
    const validated = validateNewAccountRules({
      type: "CREDIT_CARD",
      isShared: true,
      isEmergencyFund: false,
      ownerMemberId: null,
      balance: Money.zero(),
      creditLimit: Money.fromString("20000000.00"),
      availableLimit: null,
    });

    expect(validated.creditLimit?.toDecimalString()).toBe("20000000.00");
    expect(validated.availableLimit?.toDecimalString()).toBe("20000000.00");

    // Rejects availableLimit > creditLimit
    expect(() =>
      validateNewAccountRules({
        type: "CREDIT_CARD",
        isShared: true,
        isEmergencyFund: false,
        ownerMemberId: null,
        balance: Money.zero(),
        creditLimit: Money.fromString("10000000.00"),
        availableLimit: Money.fromString("12000000.00"),
      }),
    ).toThrow(ValidationError);

    // Rejects emergency fund flag on CREDIT_CARD
    expect(() =>
      validateNewAccountRules({
        type: "CREDIT_CARD",
        isShared: true,
        isEmergencyFund: true,
        ownerMemberId: null,
        balance: Money.zero(),
        creditLimit: Money.fromString("10000000.00"),
        availableLimit: null,
      }),
    ).toThrow(ValidationError);

    // Rejects credit limits on non-CREDIT_CARD accounts
    expect(() =>
      validateNewAccountRules({
        type: "BANK",
        isShared: true,
        isEmergencyFund: true,
        ownerMemberId: null,
        balance: Money.fromString("5000000.00"),
        creditLimit: Money.fromString("10000000.00"),
        availableLimit: null,
      }),
    ).toThrow(ValidationError);

    // Validates update rules on CREDIT_CARD
    const cc = makeAccount({
      type: "CREDIT_CARD",
      creditLimit: Money.fromString("15000000.00"),
      availableLimit: Money.fromString("12000000.00"),
    });
    expect(() =>
      validateUpdateAccountRules({
        existing: cc,
        creditLimit: Money.fromString("10000000.00"),
      }),
    ).toThrow(ValidationError);
  });

  it("enforces shared vs personal account visibility", () => {
    const shared = { isShared: true, ownerMemberId: "owner_a" };
    const ownerPersonal = { isShared: false, ownerMemberId: "owner_a" };
    const childPersonal = { isShared: false, ownerMemberId: "child_a" };

    expect(isAccountVisibleToMember(shared, "MEMBER", ["child_a"])).toBe(true);
    expect(isAccountVisibleToMember(ownerPersonal, "MEMBER", ["child_a"])).toBe(
      false,
    );
    expect(
      isAccountVisibleToMember(ownerPersonal, "MEMBER", ["spouse_a", "owner_a"]),
    ).toBe(true);
    expect(isAccountVisibleToMember(childPersonal, "OWNER", ["owner_a"])).toBe(
      true,
    );
  });
});

describe("Category domain rules (unit)", () => {
  it("enforces INCOME ACTIVE/PASSIVE and 2-level EXPENSE hierarchy rules", () => {
    expect(() =>
      validateNewCategoryRules({
        type: "INCOME",
        incomeClass: null,
        parent: null,
        parentId: null,
        isSinkingFund: false,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateNewCategoryRules({
        type: "INCOME",
        incomeClass: "ACTIVE",
        parent: null,
        parentId: "cat_1",
        isSinkingFund: false,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateNewCategoryRules({
        type: "EXPENSE",
        incomeClass: "ACTIVE",
        parent: null,
        parentId: null,
        isSinkingFund: false,
      }),
    ).toThrow(ValidationError);

    // Rejects 3rd-level nesting (sub-category under sub-category)
    const subCategoryParent = makeCategory({
      id: "sub_1",
      parentId: "main_1",
    });
    expect(() =>
      validateNewCategoryRules({
        type: "EXPENSE",
        incomeClass: null,
        parent: subCategoryParent,
        parentId: "sub_1",
        isSinkingFund: false,
      }),
    ).toThrow(ValidationError);

    // Rejects creating sub-category under archived main category
    const archivedMain = makeCategory({
      id: "main_archived",
      parentId: null,
      isActive: false,
      archivedAt: new Date(),
    });
    expect(() =>
      validateNewCategoryRules({
        type: "EXPENSE",
        incomeClass: null,
        parent: archivedMain,
        parentId: "main_archived",
        isSinkingFund: false,
      }),
    ).toThrow(ValidationError);
  });
});

describe("Account & Category Use Cases (unit)", () => {
  it("prevents MEMBER from creating shared accounts or cross-member personal accounts", async () => {
    const repo: AccountRepository = {
      list: vi.fn(),
      findById: vi.fn(),
      create: vi.fn().mockResolvedValue(
        makeAccount({ isShared: false, ownerMemberId: "child_a" }),
      ),
      update: vi.fn(),
      softArchive: vi.fn(),
    };
    const checker: HouseholdMemberChecker = {
      memberExistsInHousehold: vi.fn().mockResolvedValue(true),
    };

    const useCase = new CreateAccountUseCase(repo, checker);
    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      visibleMemberIds: ["child_a"],
    });

    await expect(
      useCase.execute(childCtx, {
        name: "Shared Wallet",
        type: "EWALLET",
        isShared: true,
        isEmergencyFund: false,
        ownerMemberId: null,
        balance: Money.zero(),
        creditLimit: null,
        availableLimit: null,
      }),
    ).rejects.toThrow(ForbiddenError);

    const personal = await useCase.execute(childCtx, {
      name: "My Pocket",
      type: "POCKET",
      isShared: false,
      isEmergencyFund: false,
      ownerMemberId: null,
      balance: Money.fromString("100000.00"),
      creditLimit: null,
      availableLimit: null,
    });
    expect(personal.isShared).toBe(false);
    expect(personal.ownerMemberId).toBe("child_a");
  });

  it("enforces menu access, duplicate detection, and soft-archive idempotency on categories", async () => {
    const existing = makeCategory({ id: "cat_1", name: "Groceries" });
    const archived = makeCategory({
      id: "cat_1",
      name: "Groceries",
      isActive: false,
      archivedAt: new Date(),
    });

    const repo: CategoryRepository = {
      list: vi.fn(),
      findById: vi.fn().mockResolvedValue(archived),
      findByIds: vi.fn().mockResolvedValue([]),
      findDuplicate: vi.fn().mockResolvedValue(existing),
      create: vi.fn(),
      update: vi.fn(),
      softArchive: vi.fn(),
    };

    // Member without "budgets" menu is forbidden
    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions"],
    });
    await expect(
      new CreateCategoryUseCase(repo).execute(childCtx, {
        type: "EXPENSE",
        incomeClass: null,
        parentId: null,
        name: "Snacks",
        description: null,
        isSinkingFund: false,
      }),
    ).rejects.toThrow(ForbiddenError);

    // Owner gets ConflictError on duplicate name
    await expect(
      new CreateCategoryUseCase(repo).execute(makeContext(), {
        type: "EXPENSE",
        incomeClass: null,
        parentId: null,
        name: "Groceries",
        description: null,
        isSinkingFund: false,
      }),
    ).rejects.toThrow(ConflictError);

    // Archiving an already archived category is idempotent without calling repo.softArchive again
    const archiveRes = await new ArchiveCategoryUseCase(repo).execute(
      makeContext(),
      "cat_1",
    );
    expect(archiveRes.category.isActive).toBe(false);
    expect(archiveRes.archivedChildrenCount).toBe(0);
    expect(repo.softArchive).not.toHaveBeenCalled();
  });
});
