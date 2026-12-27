import type { HouseholdMemberRecord } from "./identity.types";

export interface CreateHouseholdWithOwnerInput {
  householdName: string;
  baseCurrency: string;
  ownerName: string;
  ownerEmail: string;
  passwordHash: string;
  defaultAllowedMenus: string[];
}

export interface IdentityRepository {
  findMemberByEmail(email: string): Promise<HouseholdMemberRecord | null>;
  findMemberById(
    householdId: string,
    memberId: string,
  ): Promise<HouseholdMemberRecord | null>;
  createHouseholdWithOwner(
    input: CreateHouseholdWithOwnerInput,
  ): Promise<HouseholdMemberRecord>;
}
