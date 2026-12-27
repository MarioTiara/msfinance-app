import { z } from "zod";
import type {
  HouseholdMemberRecord,
  MemberRole,
} from "@/modules/identity/domain/identity.types";
import { ALL_MENUS, type MenuKey } from "@/shared/auth/tenant-context";

const MenuKeySchema = z.enum(ALL_MENUS);

const UniqueMenusSchema = z
  .array(MenuKeySchema)
  .transform((menus): MenuKey[] => Array.from(new Set(menus)));

const UniqueMemberIdsSchema = z
  .array(z.string().trim().min(1, "Member ID cannot be empty"))
  .transform((ids): string[] => Array.from(new Set(ids)));

export const CreateMemberSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),
  email: z
    .string()
    .trim()
    .email("Please provide a valid email address")
    .max(255, "Email must be at most 255 characters"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  allowedMenus: UniqueMenusSchema.optional().default([
    "dashboard",
    "transactions",
  ]),
  visibleMemberIds: UniqueMemberIdsSchema.optional().default([]),
});

export type CreateMemberDto = z.infer<typeof CreateMemberSchema>;

export const UpdateMemberSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name must be at most 100 characters")
      .optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) => data.name !== undefined || data.isActive !== undefined,
    "At least one field (name or isActive) must be provided",
  );

export type UpdateMemberDto = z.infer<typeof UpdateMemberSchema>;

export const UpdateMemberPermissionsSchema = z.object({
  allowedMenus: UniqueMenusSchema,
  visibleMemberIds: UniqueMemberIdsSchema,
});

export type UpdateMemberPermissionsDto = z.infer<
  typeof UpdateMemberPermissionsSchema
>;

export const ListMembersQuerySchema = z.object({
  includeInactive: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

export type ListMembersQueryDto = z.infer<typeof ListMembersQuerySchema>;

export interface MemberPermissionsDto {
  memberId: string;
  householdId: string;
  role: MemberRole;
  allowedMenus: string[];
  visibleMemberIds: string[];
  updatedAt: string | null;
}

export interface MemberWithPermissionsDto {
  id: string;
  householdId: string;
  email: string;
  name: string;
  role: MemberRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  permissions: {
    allowedMenus: string[];
    visibleMemberIds: string[];
  };
}

export function toMemberWithPermissionsDto(
  record: HouseholdMemberRecord,
): MemberWithPermissionsDto {
  const allowedMenus =
    record.member.role === "OWNER"
      ? [...ALL_MENUS]
      : (record.permission?.allowedMenus ?? []);

  return {
    id: record.member.id,
    householdId: record.member.householdId,
    email: record.member.email,
    name: record.member.name,
    role: record.member.role,
    isActive: record.member.isActive,
    createdAt: record.member.createdAt.toISOString(),
    updatedAt: record.member.updatedAt.toISOString(),
    permissions: {
      allowedMenus,
      visibleMemberIds: record.permission?.visibleMemberIds ?? [
        record.member.id,
      ],
    },
  };
}

export function toMemberPermissionsDto(
  record: HouseholdMemberRecord,
): MemberPermissionsDto {
  const allowedMenus =
    record.member.role === "OWNER"
      ? [...ALL_MENUS]
      : (record.permission?.allowedMenus ?? []);

  return {
    memberId: record.member.id,
    householdId: record.member.householdId,
    role: record.member.role,
    allowedMenus,
    visibleMemberIds: record.permission?.visibleMemberIds ?? [record.member.id],
    updatedAt: record.permission?.updatedAt.toISOString() ?? null,
  };
}
