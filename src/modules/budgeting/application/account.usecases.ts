import {
  isAccountVisibleToMember,
  validateNewAccountRules,
  validateUpdateAccountRules,
} from "@/modules/budgeting/domain/account.entity";
import type { AccountRepository } from "@/modules/budgeting/domain/account.repository";
import {
  toAccountDto,
  type AccountDto,
  type CreateAccountDto,
  type ListAccountsQueryDto,
  type UpdateAccountDto,
} from "@/modules/budgeting/interface/account.dto";
import { getVisibleMemberIds } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

export interface HouseholdMemberChecker {
  memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean>;
}

export class ListAccountsUseCase {
  constructor(private readonly accountRepository: AccountRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListAccountsQueryDto,
  ): Promise<AccountDto[]> {
    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);

    const accounts = await this.accountRepository.list(ctx.householdId, {
      includeArchived: query?.includeArchived ?? false,
      type: query?.type,
      visibleMemberIds,
    });

    return accounts.map(toAccountDto);
  }
}

export class GetAccountUseCase {
  constructor(private readonly accountRepository: AccountRepository) {}

  public async execute(
    ctx: TenantContext,
    accountId: string,
  ): Promise<AccountDto> {
    const account = await this.accountRepository.findById(
      ctx.householdId,
      accountId,
    );

    if (!account) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }

    if (
      !isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))
    ) {
      throw new ForbiddenError(
        "You do not have permission to view this personal account",
        "ACCOUNT_VISIBILITY_DENIED",
      );
    }

    return toAccountDto(account);
  }
}

export class CreateAccountUseCase {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly memberChecker: HouseholdMemberChecker,
  ) {}

  public async execute(
    ctx: TenantContext,
    input: CreateAccountDto,
  ): Promise<AccountDto> {
    let resolvedOwnerId = input.ownerMemberId;

    if (ctx.role !== "OWNER") {
      if (input.isShared) {
        throw new ForbiddenError(
          "Only the household owner can create shared accounts",
          "OWNER_REQUIRED",
        );
      }
      if (resolvedOwnerId !== null && resolvedOwnerId !== ctx.memberId) {
        throw new ForbiddenError(
          "Members can only create personal accounts for themselves",
          "OWNER_REQUIRED",
        );
      }
      resolvedOwnerId = ctx.memberId;
    } else {
      if (!input.isShared && resolvedOwnerId === null) {
        resolvedOwnerId = ctx.memberId;
      }

      if (resolvedOwnerId !== null) {
        const exists = await this.memberChecker.memberExistsInHousehold(
          ctx.householdId,
          resolvedOwnerId,
        );
        if (!exists) {
          throw new ValidationError(
            "ownerMemberId must belong to your household",
            [
              {
                field: "ownerMemberId",
                message: "Member does not exist in your household",
              },
            ],
            "INVALID_ACCOUNT_OWNER",
          );
        }
      }
    }

    const validated = validateNewAccountRules({
      type: input.type,
      isShared: input.isShared,
      isEmergencyFund: input.isEmergencyFund,
      ownerMemberId: resolvedOwnerId,
      balance: input.balance,
      creditLimit: input.creditLimit,
      availableLimit: input.availableLimit,
    });

    const created = await this.accountRepository.create(ctx.householdId, {
      ownerMemberId: validated.ownerMemberId,
      name: input.name.trim(),
      type: input.type,
      isShared: input.isShared,
      isEmergencyFund: input.isEmergencyFund,
      balance: input.balance,
      creditLimit: validated.creditLimit,
      availableLimit: validated.availableLimit,
    });

    return toAccountDto(created);
  }
}

export class UpdateAccountUseCase {
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly memberChecker: HouseholdMemberChecker,
  ) {}

  public async execute(
    ctx: TenantContext,
    accountId: string,
    input: UpdateAccountDto,
  ): Promise<AccountDto> {
    const existing = await this.accountRepository.findById(
      ctx.householdId,
      accountId,
    );
    if (!existing) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }

    if (ctx.role !== "OWNER") {
      if (existing.isShared || existing.ownerMemberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only modify your own personal accounts",
          "OWNER_REQUIRED",
        );
      }
      if (input.isShared === true) {
        throw new ForbiddenError(
          "Only the household owner can mark an account as shared",
          "OWNER_REQUIRED",
        );
      }
      if (
        input.ownerMemberId !== undefined &&
        input.ownerMemberId !== ctx.memberId
      ) {
        throw new ForbiddenError(
          "Only the household owner can reassign account ownership",
          "OWNER_REQUIRED",
        );
      }
    }

    let nextOwnerMemberId = input.ownerMemberId;
    if (
      input.isShared === false &&
      nextOwnerMemberId === undefined &&
      existing.ownerMemberId === null
    ) {
      nextOwnerMemberId = ctx.memberId;
    }

    if (nextOwnerMemberId !== undefined && nextOwnerMemberId !== null) {
      const exists = await this.memberChecker.memberExistsInHousehold(
        ctx.householdId,
        nextOwnerMemberId,
      );
      if (!exists) {
        throw new ValidationError(
          "ownerMemberId must belong to your household",
          [
            {
              field: "ownerMemberId",
              message: "Member does not exist in your household",
            },
          ],
          "INVALID_ACCOUNT_OWNER",
        );
      }
    }

    validateUpdateAccountRules({
      existing,
      isShared: input.isShared,
      isEmergencyFund: input.isEmergencyFund,
      ownerMemberId: nextOwnerMemberId,
      creditLimit: input.creditLimit,
      availableLimit: input.availableLimit,
    });

    let archivedAt: Date | null | undefined;
    if (input.isActive === false && existing.isActive) {
      archivedAt = new Date();
    } else if (input.isActive === true) {
      archivedAt = null;
    }

    const updated = await this.accountRepository.update(
      ctx.householdId,
      accountId,
      {
        name: input.name?.trim(),
        isShared: input.isShared,
        isEmergencyFund: input.isEmergencyFund,
        ownerMemberId: nextOwnerMemberId,
        creditLimit: input.creditLimit,
        availableLimit: input.availableLimit,
        isActive: input.isActive,
        archivedAt,
      },
    );

    if (!updated) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }

    return toAccountDto(updated);
  }
}

export class ArchiveAccountUseCase {
  constructor(private readonly accountRepository: AccountRepository) {}

  public async execute(
    ctx: TenantContext,
    accountId: string,
  ): Promise<AccountDto> {
    const existing = await this.accountRepository.findById(
      ctx.householdId,
      accountId,
    );
    if (!existing) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }

    if (ctx.role !== "OWNER") {
      if (existing.isShared || existing.ownerMemberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only archive your own personal accounts",
          "OWNER_REQUIRED",
        );
      }
    }

    if (!existing.isActive) {
      return toAccountDto(existing);
    }

    const archived = await this.accountRepository.softArchive(
      ctx.householdId,
      accountId,
      new Date(),
    );
    if (!archived) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }

    return toAccountDto(archived);
  }
}
