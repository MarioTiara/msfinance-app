import { describe, expect, it, vi } from "vitest";
import { CreateMemberUseCase } from "@/modules/identity/application/create-member.usecase";
import { DeactivateMemberUseCase } from "@/modules/identity/application/deactivate-member.usecase";
import { GetMemberUseCase } from "@/modules/identity/application/get-member.usecase";
import { ListMembersUseCase } from "@/modules/identity/application/list-members.usecase";
import { UpdateMemberPermissionsUseCase } from "@/modules/identity/application/update-member-permissions.usecase";
import { UpdateMemberUseCase } from "@/modules/identity/application/update-member.usecase";
import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import type { HouseholdMemberRecord } from "@/modules/identity/domain/identity.types";
import {
  canViewMember,
  getVisibleMemberIds,
  requireMenuAccess,
  requireOwner,
} from "@/shared/auth/authorization";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a", "spouse_a", "child_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeMemberRecord(
  overrides?: Partial<{
    id: string;
    householdId: string;
    email: string;
    name: string;
    role: "OWNER" | "MEMBER";
    isActive: boolean;
    allowedMenus: string[];
    visibleMemberIds: string[];
  }>,
): HouseholdMemberRecord {
  const now = new Date();
  const id = overrides?.id ?? "child_a";
  const householdId = overrides?.householdId ?? "hh_a";
  const role = overrides?.role ?? "MEMBER";

  return {
    household: {
      id: householdId,
      name: "Household A",
      baseCurrency: "IDR",
      createdAt: now,
      updatedAt: now,
    },
    member: {
      id,
      householdId,
      email: overrides?.email ?? "child@example.com",
      name: overrides?.name ?? "Child A",
      passwordHash: "hashed",
      role,
      isActive: overrides?.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    },
    permission: {
      id: `perm_${id}`,
      householdId,
      memberId: id,
      allowedMenus: overrides?.allowedMenus ?? ["transactions"],
      visibleMemberIds: overrides?.visibleMemberIds ?? [id],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
      updatedAt: now,
    },
  };
}

function createMockRepo(
  overrides?: Partial<IdentityRepository>,
): IdentityRepository {
  return {
    findMemberByEmail: vi.fn().mockResolvedValue(null),
    findMemberById: vi.fn().mockResolvedValue(null),
    listMembers: vi.fn().mockResolvedValue([]),
    findExistingMemberIds: vi.fn().mockResolvedValue([]),
    findExistingCategoryIds: vi.fn().mockResolvedValue([]),
    createHouseholdWithOwner: vi.fn(),
    createMember: vi.fn(),
    updateMember: vi.fn(),
    updateMemberPermissions: vi.fn(),
    ...overrides,
  };
}

describe("Authorization guard helpers", () => {
  it("enforces Owner-only access with requireOwner", () => {
    expect(() => requireOwner(makeContext({ role: "OWNER" }))).not.toThrow();

    const memberCtx = makeContext({
      memberId: "spouse_a",
      role: "MEMBER",
      allowedMenus: [...ALL_MENUS],
    });
    expect(() => requireOwner(memberCtx)).toThrow(ForbiddenError);
  });

  it("enforces Menu-Level Permissions with requireMenuAccess", () => {
    const ownerCtx = makeContext({ role: "OWNER", allowedMenus: [] });
    expect(() => requireMenuAccess(ownerCtx, "settings")).not.toThrow();
    expect(() => requireMenuAccess(ownerCtx, "debt")).not.toThrow();

    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions"],
    });
    expect(() => requireMenuAccess(childCtx, "transactions")).not.toThrow();
    expect(() => requireMenuAccess(childCtx, "wealth")).toThrow(ForbiddenError);
    expect(() => requireMenuAccess(childCtx, "settings")).toThrow(
      ForbiddenError,
    );
  });

  it("computes deduplicated visibleMemberIds and checks canViewMember", () => {
    const childCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      visibleMemberIds: [],
    });
    expect(getVisibleMemberIds(childCtx)).toEqual(["child_a"]);
    expect(canViewMember(childCtx, "child_a")).toBe(true);
    expect(canViewMember(childCtx, "owner_a")).toBe(false);

    const spouseCtx = makeContext({
      memberId: "spouse_a",
      role: "MEMBER",
      visibleMemberIds: ["owner_a", "spouse_a", "owner_a"],
    });
    expect(getVisibleMemberIds(spouseCtx)).toEqual(["spouse_a", "owner_a"]);
    expect(canViewMember(spouseCtx, "owner_a")).toBe(true);
    expect(canViewMember(spouseCtx, "child_a")).toBe(false);

    const ownerCtx = makeContext({ role: "OWNER", visibleMemberIds: ["owner_a"] });
    expect(canViewMember(ownerCtx, "any_household_member")).toBe(true);
  });
});

describe("Member CRUD & Permissions Use Cases (unit)", () => {
  it("allows Owner to create a member and rejects non-Owner, duplicate email, and cross-tenant visibleMemberIds", async () => {
    const ownerCtx = makeContext();
    const memberCtx = makeContext({ memberId: "spouse_a", role: "MEMBER" });

    const createdRecord = makeMemberRecord({
      id: "child_a",
      allowedMenus: ["transactions"],
      visibleMemberIds: ["child_a", "owner_a"],
    });

    const repo = createMockRepo({
      findExistingMemberIds: vi.fn().mockResolvedValue(["owner_a"]),
      createMember: vi.fn().mockResolvedValue(createdRecord),
    });

    const useCase = new CreateMemberUseCase(repo);

    await expect(
      useCase.execute(memberCtx, {
        name: "Child",
        email: "child@example.com",
        password: "Password123!",
        allowedMenus: ["transactions"],
        visibleMemberIds: [],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      }),
    ).rejects.toThrow(ForbiddenError);

    const result = await useCase.execute(ownerCtx, {
      name: "Child A",
      email: "CHILD@Example.com",
      password: "Password123!",
      allowedMenus: ["transactions"],
      visibleMemberIds: ["owner_a"],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
    });
    expect(repo.findExistingMemberIds).toHaveBeenCalledWith("hh_a", ["owner_a"]);
    expect(result.id).toBe("child_a");

    // Duplicate email
    const dupRepo = createMockRepo({
      findMemberByEmail: vi.fn().mockResolvedValue(createdRecord),
    });
    await expect(
      new CreateMemberUseCase(dupRepo).execute(ownerCtx, {
        name: "Child A",
        email: "child@example.com",
        password: "Password123!",
        allowedMenus: ["transactions"],
        visibleMemberIds: [],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      }),
    ).rejects.toThrow(ConflictError);

    // Cross-tenant visibleMemberIds
    const crossTenantRepo = createMockRepo({
      findExistingMemberIds: vi.fn().mockResolvedValue([]),
    });
    await expect(
      new CreateMemberUseCase(crossTenantRepo).execute(ownerCtx, {
        name: "Child A",
        email: "newchild@example.com",
        password: "Password123!",
        allowedMenus: ["transactions"],
        visibleMemberIds: ["member_in_household_b"],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("enforces menu access and visibleMemberIds in ListMembersUseCase and GetMemberUseCase", async () => {
    const repo = createMockRepo({
      listMembers: vi.fn().mockResolvedValue([makeMemberRecord({ id: "spouse_a" })]),
      findMemberById: vi.fn().mockResolvedValue(makeMemberRecord({ id: "child_a" })),
    });

    const noSettingsCtx = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions"],
    });
    await expect(
      new ListMembersUseCase(repo).execute(noSettingsCtx),
    ).rejects.toThrow(ForbiddenError);

    const spouseSettingsCtx = makeContext({
      memberId: "spouse_a",
      role: "MEMBER",
      allowedMenus: ["settings", "transactions"],
      visibleMemberIds: ["spouse_a", "owner_a"],
    });
    await new ListMembersUseCase(repo).execute(spouseSettingsCtx);
    expect(repo.listMembers).toHaveBeenCalledWith("hh_a", {
      memberIds: ["spouse_a", "owner_a"],
      includeInactive: false,
    });

    // Spouse cannot view child_a who is not in spouse's visibleMemberIds
    await expect(
      new GetMemberUseCase(repo).execute(spouseSettingsCtx, "child_a"),
    ).rejects.toThrow(ForbiddenError);
  });

  it("prevents Owner self-deactivation and returns NotFound for cross-tenant members", async () => {
    const ownerCtx = makeContext({ memberId: "owner_a" });
    const ownerRecord = makeMemberRecord({ id: "owner_a", role: "OWNER" });
    const repo = createMockRepo({
      findMemberById: vi.fn().mockResolvedValue(ownerRecord),
    });

    await expect(
      new UpdateMemberUseCase(repo).execute(ownerCtx, "owner_a", {
        isActive: false,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      new DeactivateMemberUseCase(repo).execute(ownerCtx, "owner_a"),
    ).rejects.toThrow(ValidationError);

    const missingRepo = createMockRepo({
      findMemberById: vi.fn().mockResolvedValue(null),
    });
    await expect(
      new DeactivateMemberUseCase(missingRepo).execute(ownerCtx, "member_b"),
    ).rejects.toThrow(NotFoundError);
  });

  it("validates permission updates and always keeps target member in their own visibleMemberIds", async () => {
    const ownerCtx = makeContext();
    const childRecord = makeMemberRecord({ id: "child_a", role: "MEMBER" });
    const updatedRecord = makeMemberRecord({
      id: "child_a",
      role: "MEMBER",
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: ["child_a", "owner_a"],
    });

    const repo = createMockRepo({
      findMemberById: vi.fn().mockResolvedValue(childRecord),
      findExistingMemberIds: vi.fn().mockResolvedValue(["owner_a"]),
      updateMemberPermissions: vi.fn().mockResolvedValue(updatedRecord),
    });

    const useCase = new UpdateMemberPermissionsUseCase(repo);
    const result = await useCase.execute(ownerCtx, "child_a", {
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: ["owner_a"],
    });

    expect(repo.updateMemberPermissions).toHaveBeenCalledWith("hh_a", "child_a", {
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: ["child_a", "owner_a"],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
    });
    expect(result.allowedMenus).toEqual(["dashboard", "transactions"]);
    expect(result.visibleMemberIds).toEqual(["child_a", "owner_a"]);

    // Rejects restricting Owner
    const ownerRepo = createMockRepo({
      findMemberById: vi
        .fn()
        .mockResolvedValue(makeMemberRecord({ id: "owner_a", role: "OWNER" })),
    });
    await expect(
      new UpdateMemberPermissionsUseCase(ownerRepo).execute(ownerCtx, "owner_a", {
        allowedMenus: ["dashboard"],
        visibleMemberIds: ["owner_a"],
      }),
    ).rejects.toThrow(ValidationError);
  });
});
