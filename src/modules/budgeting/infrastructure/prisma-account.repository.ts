import type { Account } from "@prisma/client";
import type { HouseholdMemberChecker } from "@/modules/budgeting/application/account.usecases";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  AccountRepository,
  CreateAccountRepositoryInput,
  ListAccountsFilter,
  UpdateAccountRepositoryInput,
} from "@/modules/budgeting/domain/account.repository";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

function mapAccount(row: Account): AccountEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    ownerMemberId: row.ownerMemberId,
    name: row.name,
    type: row.type,
    isShared: row.isShared,
    isEmergencyFund: row.isEmergencyFund,
    balance: Money.fromDecimalLike(row.balance),
    creditLimit:
      row.creditLimit !== null ? Money.fromDecimalLike(row.creditLimit) : null,
    availableLimit:
      row.availableLimit !== null
        ? Money.fromDecimalLike(row.availableLimit)
        : null,
    isActive: row.isActive,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaAccountRepository
  implements AccountRepository, HouseholdMemberChecker
{
  public async memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean> {
    const member = await prisma.householdMember.findFirst({
      where: {
        id: memberId,
        householdId,
      },
      select: { id: true },
    });
    return member !== null;
  }

  public async list(
    householdId: string,
    filter?: ListAccountsFilter,
  ): Promise<AccountEntity[]> {
    const rows = await prisma.account.findMany({
      where: {
        householdId,
        ...(filter?.includeArchived ? {} : { isActive: true }),
        ...(filter?.type ? { type: filter.type } : {}),
        ...(filter?.visibleMemberIds !== undefined
          ? {
              OR: [
                { isShared: true },
                { ownerMemberId: { in: [...filter.visibleMemberIds] } },
              ],
            }
          : {}),
      },
      orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
    });

    return rows.map(mapAccount);
  }

  public async findById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null> {
    const row = await prisma.account.findFirst({
      where: {
        id: accountId,
        householdId,
      },
    });
    return row ? mapAccount(row) : null;
  }

  public async create(
    householdId: string,
    input: CreateAccountRepositoryInput,
  ): Promise<AccountEntity> {
    const row = await prisma.account.create({
      data: {
        householdId,
        ownerMemberId: input.ownerMemberId,
        name: input.name,
        type: input.type,
        isShared: input.isShared,
        isEmergencyFund: input.isEmergencyFund,
        balance: input.balance.toDecimalString(),
        creditLimit: input.creditLimit?.toDecimalString() ?? null,
        availableLimit: input.availableLimit?.toDecimalString() ?? null,
        isActive: true,
        archivedAt: null,
      },
    });

    return mapAccount(row);
  }

  public async update(
    householdId: string,
    accountId: string,
    input: UpdateAccountRepositoryInput,
  ): Promise<AccountEntity | null> {
    const result = await prisma.account.updateMany({
      where: {
        id: accountId,
        householdId,
      },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.ownerMemberId !== undefined
          ? { ownerMemberId: input.ownerMemberId }
          : {}),
        ...(input.isShared !== undefined ? { isShared: input.isShared } : {}),
        ...(input.isEmergencyFund !== undefined
          ? { isEmergencyFund: input.isEmergencyFund }
          : {}),
        ...(input.creditLimit !== undefined
          ? { creditLimit: input.creditLimit?.toDecimalString() ?? null }
          : {}),
        ...(input.availableLimit !== undefined
          ? { availableLimit: input.availableLimit?.toDecimalString() ?? null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.archivedAt !== undefined
          ? { archivedAt: input.archivedAt }
          : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findById(householdId, accountId);
  }

  public async softArchive(
    householdId: string,
    accountId: string,
    archivedAt: Date,
  ): Promise<AccountEntity | null> {
    const result = await prisma.account.updateMany({
      where: {
        id: accountId,
        householdId,
      },
      data: {
        isActive: false,
        archivedAt,
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findById(householdId, accountId);
  }
}

export const accountRepository = new PrismaAccountRepository();
