import { Prisma } from "@prisma/client";
import type {
  CreateHouseholdWithOwnerInput,
  CreateMemberInput,
  IdentityRepository,
  UpdateMemberInput,
  UpdateMemberPermissionsInput,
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
          isCategoryRestricted: row.permission.isCategoryRestricted,
          allowedCategoryIds: row.permission.allowedCategoryIds,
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

  public async listMembers(
    householdId: string,
    options?: { memberIds?: readonly string[]; includeInactive?: boolean },
  ): Promise<HouseholdMemberRecord[]> {
    const rows = await prisma.householdMember.findMany({
      where: {
        householdId,
        ...(options?.includeInactive ? {} : { isActive: true }),
        ...(options?.memberIds !== undefined
          ? { id: { in: [...options.memberIds] } }
          : {}),
      },
      include: {
        household: true,
        permission: true,
      },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    });

    return rows.map(mapMemberRecord);
  }

  public async findExistingMemberIds(
    householdId: string,
    memberIds: readonly string[],
  ): Promise<string[]> {
    if (memberIds.length === 0) {
      return [];
    }

    const rows = await prisma.householdMember.findMany({
      where: {
        householdId,
        id: { in: [...memberIds] },
      },
      select: { id: true },
    });

    return rows.map((row) => row.id);
  }

  public async findExistingCategoryIds(
    householdId: string,
    categoryIds: readonly string[],
  ): Promise<string[]> {
    if (categoryIds.length === 0) {
      return [];
    }

    const rows = await prisma.category.findMany({
      where: {
        householdId,
        id: { in: [...categoryIds] },
      },
      select: { id: true },
    });

    return rows.map((row) => row.id);
  }

  public async findMemberContext(
    householdId: string,
    memberId: string,
  ): Promise<TenantMemberSnapshot | null> {
    const record = await this.findMemberById(householdId, memberId);
    if (!record) {
      return null;
    }

    let visibleMemberIds: string[];
    if (record.member.role === "OWNER") {
      const allMembers = await prisma.householdMember.findMany({
        where: { householdId },
        select: { id: true },
      });
      visibleMemberIds = allMembers.map((m) => m.id);
    } else {
      visibleMemberIds = record.permission?.visibleMemberIds ?? [
        record.member.id,
      ];
    }

    return {
      id: record.member.id,
      householdId: record.member.householdId,
      role: record.member.role,
      isActive: record.member.isActive,
      allowedMenus: record.permission?.allowedMenus ?? [],
      visibleMemberIds,
      isCategoryRestricted:
        record.member.role === "OWNER"
          ? false
          : (record.permission?.isCategoryRestricted ?? false),
      allowedCategoryIds:
        record.member.role === "OWNER"
          ? []
          : (record.permission?.allowedCategoryIds ?? []),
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

  public async createMember(
    input: CreateMemberInput,
  ): Promise<HouseholdMemberRecord> {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const member = await tx.householdMember.create({
          data: {
            householdId: input.householdId,
            email: input.email,
            name: input.name,
            passwordHash: input.passwordHash,
            role: "MEMBER",
            isActive: true,
          },
          include: {
            household: true,
          },
        });

        const visibleMemberIds = Array.from(
          new Set([member.id, ...input.visibleMemberIds]),
        );

        const permission = await tx.memberPermission.create({
          data: {
            householdId: input.householdId,
            memberId: member.id,
            allowedMenus: input.allowedMenus,
            visibleMemberIds,
            isCategoryRestricted: input.isCategoryRestricted,
            allowedCategoryIds: input.allowedCategoryIds,
          },
        });

        return {
          ...member,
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

  public async updateMember(
    householdId: string,
    memberId: string,
    input: UpdateMemberInput,
  ): Promise<HouseholdMemberRecord | null> {
    const result = await prisma.householdMember.updateMany({
      where: {
        id: memberId,
        householdId,
      },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findMemberById(householdId, memberId);
  }

  public async updateMemberPermissions(
    householdId: string,
    memberId: string,
    input: UpdateMemberPermissionsInput,
  ): Promise<HouseholdMemberRecord | null> {
    const existing = await prisma.householdMember.findFirst({
      where: {
        id: memberId,
        householdId,
      },
      select: { id: true },
    });

    if (!existing) {
      return null;
    }

    await prisma.$transaction(async (tx) => {
      const updated = await tx.memberPermission.updateMany({
        where: {
          householdId,
          memberId,
        },
        data: {
          allowedMenus: input.allowedMenus,
          visibleMemberIds: input.visibleMemberIds,
          isCategoryRestricted: input.isCategoryRestricted,
          allowedCategoryIds: input.allowedCategoryIds,
        },
      });

      if (updated.count === 0) {
        await tx.memberPermission.create({
          data: {
            householdId,
            memberId,
            allowedMenus: input.allowedMenus,
            visibleMemberIds: input.visibleMemberIds,
            isCategoryRestricted: input.isCategoryRestricted,
            allowedCategoryIds: input.allowedCategoryIds,
          },
        });
      }
    });

    return this.findMemberById(householdId, memberId);
  }
}

export const identityRepository = new PrismaIdentityRepository();
