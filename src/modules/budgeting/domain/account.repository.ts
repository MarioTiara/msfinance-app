import type { Money } from "@/shared/domain/money";
import type { AccountEntity, AccountType } from "./account.entity";

export interface ListAccountsFilter {
  includeArchived?: boolean;
  type?: AccountType;
  /**
   * When set (for non-owner MEMBER), returns accounts where
   * `isShared === true` OR `ownerMemberId IN visibleMemberIds`.
   */
  visibleMemberIds?: readonly string[];
}

export interface CreateAccountRepositoryInput {
  ownerMemberId: string | null;
  name: string;
  type: AccountType;
  isShared: boolean;
  isEmergencyFund: boolean;
  balance: Money;
  creditLimit: Money | null;
  availableLimit: Money | null;
}

export interface UpdateAccountRepositoryInput {
  name?: string;
  ownerMemberId?: string | null;
  isShared?: boolean;
  isEmergencyFund?: boolean;
  creditLimit?: Money | null;
  availableLimit?: Money | null;
  isActive?: boolean;
  archivedAt?: Date | null;
}

export interface AccountRepository {
  list(
    householdId: string,
    filter?: ListAccountsFilter,
  ): Promise<AccountEntity[]>;
  findById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null>;
  create(
    householdId: string,
    input: CreateAccountRepositoryInput,
  ): Promise<AccountEntity>;
  update(
    householdId: string,
    accountId: string,
    input: UpdateAccountRepositoryInput,
  ): Promise<AccountEntity | null>;
  softArchive(
    householdId: string,
    accountId: string,
    archivedAt: Date,
  ): Promise<AccountEntity | null>;
}
