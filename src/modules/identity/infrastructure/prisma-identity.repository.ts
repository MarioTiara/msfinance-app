import { Prisma } from "@prisma/client";
import type {
  CreateHouseholdWithOwnerInput,
  IdentityRepository,
} from "@/modules/identity/domain/identity.repository";
import type { HouseholdMemberRecord } from "@/modules/identity/domain/identity.types";
import type {
  TenantMemberLookup,
  TenantMemberSnapshot,
} from "@/shared/auth/tenant-context";
import { prisma } from "@/shared/db/prisma";
import { ConflictError } from "@/shared/domain/errors";

type PrismaMemberWithRelations = Prisma.HouseholdMemberGetPayload<{
  include: {
    household: true;
    permission: true;
  };
}>;

function toStringArray(value: Prisma.JsonValue | null | undefined): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function mapMemberRecord(row: PrismaMemberWithRelations): HouseholdMemberRecord {
  return {
    member: {
      id: row.id,
      householdId: row.householdId,
      email: row.email,
      name: row.name,
      passwordHash: row.passwordHash,
      role: row.role,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
    household: {
      id: row.household.id,
      name: row.household.name,
      baseCurrency: row.household.baseCurrency,
      createdAt: row.household.createdAt,
      updatedAt: row.household.updatedAt,
    },
    permission: row.permission
      ? {
          id: row.permission.id,
          householdId: row.permission.householdId,
          memberId: row.permission.memberId,
          allowedMenus: toStringArray(row.permission.allowedMenus),
          visibleMemberIds: toStringArray(row.permission.visibleMemberIds),
          updatedAt: row.permission.updatedAt,
        }
      : null,
  };
}

export class PrismaIdentityRepository
  implements IdentityRepository, TenantMemberLookup
{
  public async findMemberByEmail(
    email: string,
  ): Promise<HouseholdMemberRecord | null> {
    const row = await prisma.householdMember.findUnique({
      where: { email },
      include: {
        household: true,
        permission: true,
      },
    });

    return row ? mapMemberRecord(row) : null;
  }

  public async findMemberById(
    householdId: string,
    memberId: string,
  ): Promise<HouseholdMemberRecord | null> {
    const row = await prisma.householdMember.findFirst({
      where: {
        id: memberId,
        householdId,
      },
      include: {
        household: true,
        permission: true,
      },
    });

    return row ? mapMemberRecord(row) : null;
  }

  public async findMemberContext(
    householdId: string,
    memberId: string,
  ): Promise<TenantMemberSnapshot | null> {
    const record = await this.findMemberById(householdId, memberId);
    if (!record) {
      return null;
    }

    return {
      id: record.member.id,
      householdId: record.member.householdId,
      role: record.member.role,
      isActive: record.member.isActive,
      allowedMenus: record.permission?.allowedMenus ?? [],
      visibleMemberIds: record.permission?.visibleMemberIds ?? [
        record.member.id,
      ],
    };
  }

  public async createHouseholdWithOwner(
    input: CreateHouseholdWithOwnerInput,
  ): Promise<HouseholdMemberRecord> {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const household = await tx.household.create({
          data: {
            name: input.householdName,
            baseCurrency: input.baseCurrency,
          },
        });

        const member = await tx.householdMember.create({
          data: {
            householdId: household.id,
            email: input.ownerEmail,
            name: input.ownerName,
            passwordHash: input.passwordHash,
            role: "OWNER",
            isActive: true,
          },
        });

        const permission = await tx.memberPermission.create({
          data: {
            householdId: household.id,
            memberId: member.id,
            allowedMenus: input.defaultAllowedMenus,
            visibleMemberIds: [member.id],
          },
        });

        return {
          ...member,
          household,
          permission,
        };
      });

      return mapMemberRecord(created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          "An account with this email already exists",
          "EMAIL_ALREADY_REGISTERED",
        );
      }
      throw error;
    }
  }
}

export const identityRepository = new PrismaIdentityRepository();
