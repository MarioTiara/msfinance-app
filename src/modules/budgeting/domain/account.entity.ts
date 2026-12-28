import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

export const ACCOUNT_TYPES = [
  "BANK",
  "EWALLET",
  "CASH",
  "POCKET",
  "CREDIT_CARD",
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export interface AccountEntity {
  id: string;
  householdId: string;
  ownerMemberId: string | null;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  balance: Money;
  creditLimit: Money | null;
  availableLimit: Money | null;
  isActive: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ValidateNewAccountInput {
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  ownerMemberId: string | null;
  balance: Money;
  creditLimit: Money | null;
  availableLimit: Money | null;
}

export interface ValidatedAccountValues {
  ownerMemberId: string | null;
  creditLimit: Money | null;
  availableLimit: Money | null;
}

export function validateNewAccountRules(
  input: ValidateNewAccountInput,
): ValidatedAccountValues {
  if (!input.isShared && !input.ownerMemberId) {
    throw new ValidationError(
      "Personal (non-shared) accounts must have an ownerMemberId",
      [{ field: "ownerMemberId", message: "Required for personal accounts" }],
    );
  }

  if (input.type === "CREDIT_CARD") {
    if (input.isEmergencyFund) {
      throw new ValidationError(
        "Credit card accounts cannot be marked as emergency fund",
        [
          {
            field: "isEmergencyFund",
            message: "Credit cards cannot be emergency funds",
          },
        ],
      );
    }

    if (!input.creditLimit || !input.creditLimit.isPositive()) {
      throw new ValidationError(
        "Credit card accounts require a positive creditLimit",
        [
          {
            field: "creditLimit",
            message: "creditLimit must be greater than 0",
          },
        ],
      );
    }

    const resolvedAvailable = input.availableLimit ?? input.creditLimit;
    if (resolvedAvailable.isNegative()) {
      throw new ValidationError(
        "availableLimit cannot be negative",
        [
          {
            field: "availableLimit",
            message: "availableLimit must be >= 0",
          },
        ],
      );
    }

    if (resolvedAvailable.greaterThan(input.creditLimit)) {
      throw new ValidationError(
        "availableLimit cannot exceed creditLimit",
        [
          {
            field: "availableLimit",
            message: "availableLimit must be <= creditLimit",
          },
        ],
      );
    }

    return {
      ownerMemberId: input.ownerMemberId,
      creditLimit: input.creditLimit,
      availableLimit: resolvedAvailable,
    };
  }

  if (input.creditLimit !== null || input.availableLimit !== null) {
    throw new ValidationError(
      "creditLimit and availableLimit are only allowed for CREDIT_CARD accounts",
      [
        {
          field: "creditLimit",
          message: "Only supported when account type is CREDIT_CARD",
        },
      ],
    );
  }

  return {
    ownerMemberId: input.ownerMemberId,
    creditLimit: null,
    availableLimit: null,
  };
}

export interface ValidateUpdateAccountInput {
  existing: AccountEntity;
  isShared?: boolean;
  isEmergencyFund?: boolean;
  ownerMemberId?: string | null;
  creditLimit?: Money | null;
  availableLimit?: Money | null;
}

export function validateUpdateAccountRules(
  input: ValidateUpdateAccountInput,
): void {
  const nextIsShared = input.isShared ?? input.existing.isShared;
  const nextOwnerId =
    input.ownerMemberId !== undefined
      ? input.ownerMemberId
      : input.existing.ownerMemberId;
  const nextIsEmergencyFund =
    input.isEmergencyFund ?? input.existing.isEmergencyFund;

  if (!nextIsShared && !nextOwnerId) {
    throw new ValidationError(
      "Personal (non-shared) accounts must have an ownerMemberId",
      [{ field: "ownerMemberId", message: "Required for personal accounts" }],
    );
  }

  if (input.existing.type === "CREDIT_CARD") {
    if (nextIsEmergencyFund) {
      throw new ValidationError(
        "Credit card accounts cannot be marked as emergency fund",
        [
          {
            field: "isEmergencyFund",
            message: "Credit cards cannot be emergency funds",
          },
        ],
      );
    }

    const nextCreditLimit =
      input.creditLimit !== undefined
        ? input.creditLimit
        : input.existing.creditLimit;
    const nextAvailableLimit =
      input.availableLimit !== undefined
        ? input.availableLimit
        : input.existing.availableLimit;

    if (!nextCreditLimit || !nextCreditLimit.isPositive()) {
      throw new ValidationError(
        "Credit card accounts require a positive creditLimit",
        [{ field: "creditLimit", message: "creditLimit must be > 0" }],
      );
    }

    if (nextAvailableLimit) {
      if (nextAvailableLimit.isNegative()) {
        throw new ValidationError("availableLimit cannot be negative", [
          { field: "availableLimit", message: "availableLimit must be >= 0" },
        ]);
      }
      if (nextAvailableLimit.greaterThan(nextCreditLimit)) {
        throw new ValidationError(
          "availableLimit cannot exceed creditLimit",
          [
            {
              field: "availableLimit",
              message: "availableLimit must be <= creditLimit",
            },
          ],
        );
      }
    }
    return;
  }

  if (
    (input.creditLimit !== undefined && input.creditLimit !== null) ||
    (input.availableLimit !== undefined && input.availableLimit !== null)
  ) {
    throw new ValidationError(
      "creditLimit and availableLimit are only allowed for CREDIT_CARD accounts",
      [
        {
          field: "creditLimit",
          message: "Only supported when account type is CREDIT_CARD",
        },
      ],
    );
  }
}

export function isAccountVisibleToMember(
  account: Pick<AccountEntity, "isShared" | "ownerMemberId">,
  role: "OWNER" | "MEMBER",
  visibleMemberIds: readonly string[],
): boolean {
  if (role === "OWNER") {
    return true;
  }
  if (account.isShared) {
    return true;
  }
  return (
    account.ownerMemberId !== null &&
    visibleMemberIds.includes(account.ownerMemberId)
  );
}
