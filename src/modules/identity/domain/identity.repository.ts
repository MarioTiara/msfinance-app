import type { HouseholdMemberRecord } from "./identity.types";

export interface CreateHouseholdWithOwnerInput {
  householdName: string;
  baseCurrency: string;
  ownerName: string;
  ownerEmail: string;
  passwordHash: string;
  defaultAllowedMenus: string[];
}

export interface CreateMemberInput {
  householdId: string;
  name: string;
  email: string;
  passwordHash: string;
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
}

export interface UpdateMemberInput {
  name?: string;
  isActive?: boolean;
}

export interface UpdateMemberPermissionsInput {
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
}

export interface IdentityRepository {
  findMemberByEmail(email: string): Promise<HouseholdMemberRecord | null>;
  findMemberById(
    householdId: string,
    memberId: string,
  ): Promise<HouseholdMemberRecord | null>;
  listMembers(
    householdId: string,
    options?: { memberIds?: readonly string[]; includeInactive?: boolean },
  ): Promise<HouseholdMemberRecord[]>;
  findExistingMemberIds(
    householdId: string,
    memberIds: readonly string[],
  ): Promise<string[]>;
  findExistingCategoryIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<string[]>;
  createHouseholdWithOwner(
    input: CreateHouseholdWithOwnerInput,
  ): Promise<HouseholdMemberRecord>;
  createMember(input: CreateMemberInput): Promise<HouseholdMemberRecord>;
  updateMember(
    householdId: string,
    memberId: string,
    input: UpdateMemberInput,
  ): Promise<HouseholdMemberRecord | null>;
  updateMemberPermissions(
    householdId: string,
    memberId: string,
    input: UpdateMemberPermissionsInput,
  ): Promise<HouseholdMemberRecord | null>;
}
