import { z } from "zod";
import {
  ACCOUNT_TYPES,
  type AccountEntity,
  type AccountType,
} from "@/modules/budgeting/domain/account.entity";
import { Money } from "@/shared/domain/money";

const MoneyValueSchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx): Money => {
    try {
      return Money.fromDecimalLike(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid monetary amount",
      });
      return z.NEVER;
    }
  });

export const CreateAccountSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Account name must be at least 2 characters")
    .max(100, "Account name must be at most 100 characters"),
  type: z.enum(ACCOUNT_TYPES),
  isShared: z.boolean().optional().default(true),
  isEmergencyFund: z.boolean().optional().default(false),
  ownerMemberId: z.string().trim().min(1).nullable().optional().default(null),
  balance: MoneyValueSchema.optional().default("0.00"),
  creditLimit: MoneyValueSchema.nullable().optional().default(null),
  availableLimit: MoneyValueSchema.nullable().optional().default(null),
});

export type CreateAccountDto = z.infer<typeof CreateAccountSchema>;

export const UpdateAccountSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Account name must be at least 2 characters")
      .max(100, "Account name must be at most 100 characters")
      .optional(),
    isShared: z.boolean().optional(),
    isEmergencyFund: z.boolean().optional(),
    ownerMemberId: z.string().trim().min(1).nullable().optional(),
    creditLimit: MoneyValueSchema.nullable().optional(),
    availableLimit: MoneyValueSchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.isShared !== undefined ||
      data.isEmergencyFund !== undefined ||
      data.ownerMemberId !== undefined ||
      data.creditLimit !== undefined ||
      data.availableLimit !== undefined ||
      data.isActive !== undefined,
    "At least one field must be provided for update",
  );

export type UpdateAccountDto = z.infer<typeof UpdateAccountSchema>;

export const ListAccountsQuerySchema = z.object({
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  type: z.enum(ACCOUNT_TYPES).optional(),
});

export type ListAccountsQueryDto = z.infer<typeof ListAccountsQuerySchema>;

export interface AccountDto {
  id: string;
  householdId: string;
  ownerMemberId: string | null;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  balance: string;
  creditLimit: string | null;
  availableLimit: string | null;
  isActive: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toAccountDto(entity: AccountEntity): AccountDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    ownerMemberId: entity.ownerMemberId,
    name: entity.name,
    type: entity.type,
    isShared: entity.isShared,
    isEmergencyFund: entity.isEmergencyFund,
    balance: entity.balance.toDecimalString(),
    creditLimit: entity.creditLimit?.toDecimalString() ?? null,
    availableLimit: entity.availableLimit?.toDecimalString() ?? null,
    isActive: entity.isActive,
    archivedAt: entity.archivedAt?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}
