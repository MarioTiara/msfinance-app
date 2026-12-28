import { z } from "zod";
import type { MemberRole } from "@/modules/identity/domain/identity.types";

export const RegisterHouseholdSchema = z.object({
  householdName: z
    .string()
    .trim()
    .min(2, "Household name must be at least 2 characters")
    .max(100, "Household name must be at most 100 characters"),
  baseCurrency: z
    .string()
    .trim()
    .length(3, "Base currency must be a 3-letter ISO code")
    .regex(/^[A-Za-z]{3}$/, "Base currency must contain only letters")
    .transform((value) => value.toUpperCase())
    .optional()
    .default("IDR"),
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
});

export type RegisterHouseholdDto = z.infer<typeof RegisterHouseholdSchema>;

export const LoginSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Please provide a valid email address")
    .max(255, "Email must be at most 255 characters"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(128, "Password must be at most 128 characters"),
});

export type LoginDto = z.infer<typeof LoginSchema>;

export interface AuthHouseholdDto {
  id: string;
  name: string;
  baseCurrency: string;
}

export interface AuthMemberDto {
  id: string;
  householdId: string;
  email: string;
  name: string;
  role: MemberRole;
  isActive: boolean;
}

export interface AuthPermissionsDto {
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
}

export interface AuthMeDto {
  household: AuthHouseholdDto;
  member: AuthMemberDto;
  permissions: AuthPermissionsDto;
}

export interface AuthSessionDto extends AuthMeDto {
  accessToken: string;
}
