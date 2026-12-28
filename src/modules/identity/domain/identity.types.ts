export type MemberRole = "OWNER" | "MEMBER";

export interface HouseholdEntity {
  id: string;
  name: string;
  baseCurrency: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemberPermissionEntity {
  id: string;
  householdId: string;
  memberId: string;
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
  updatedAt: Date;
}

export interface HouseholdMemberEntity {
  id: string;
  householdId: string;
  email: string;
  name: string;
  passwordHash: string | null;
  role: MemberRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdMemberRecord {
  member: HouseholdMemberEntity;
  household: HouseholdEntity;
  permission: MemberPermissionEntity | null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeCurrency(currency: string): string {
  return currency.trim().toUpperCase();
}
