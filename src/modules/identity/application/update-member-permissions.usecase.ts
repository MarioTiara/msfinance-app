import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  toMemberPermissionsDto,
  type MemberPermissionsDto,
  type UpdateMemberPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import { requireOwner } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError, ValidationError } from "@/shared/domain/errors";

export class UpdateMemberPermissionsUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    memberId: string,
    input: UpdateMemberPermissionsDto,
  ): Promise<MemberPermissionsDto> {
    requireOwner(ctx);

    const target = await this.identityRepository.findMemberById(
      ctx.householdId,
      memberId,
    );
    if (!target) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    if (target.member.role === "OWNER") {
      throw new ValidationError(
        "Household owner permissions cannot be restricted",
        [],
        "CANNOT_RESTRICT_OWNER",
      );
    }

    if (input.visibleMemberIds.length > 0) {
      const validIds = await this.identityRepository.findExistingMemberIds(
        ctx.householdId,
        input.visibleMemberIds,
      );
      if (validIds.length !== input.visibleMemberIds.length) {
        throw new ValidationError(
          "All visibleMemberIds must belong to your household",
          [
            {
              field: "visibleMemberIds",
              message: "One or more member IDs do not exist in your household",
            },
          ],
          "INVALID_VISIBLE_MEMBERS",
        );
      }
    }

    const nextIsCategoryRestricted =
      input.isCategoryRestricted ??
      target.permission?.isCategoryRestricted ??
      false;
    const rawNextCategoryIds =
      input.allowedCategoryIds ?? target.permission?.allowedCategoryIds ?? [];

    if (rawNextCategoryIds.length > 0) {
      const validCategoryIds =
        await this.identityRepository.findExistingCategoryIds(
          ctx.householdId,
          rawNextCategoryIds,
        );
      if (validCategoryIds.length !== rawNextCategoryIds.length) {
        throw new ValidationError(
          "All allowedCategoryIds must belong to your household",
          [
            {
              field: "allowedCategoryIds",
              message:
                "One or more category IDs do not exist in your household",
            },
          ],
          "INVALID_ALLOWED_CATEGORIES",
        );
      }
    }

    // A member can always view their own records
    const normalizedVisibleIds = Array.from(
      new Set([target.member.id, ...input.visibleMemberIds]),
    );
    const normalizedCategoryIds = nextIsCategoryRestricted
      ? rawNextCategoryIds
      : [];

    const updated = await this.identityRepository.updateMemberPermissions(
      ctx.householdId,
      memberId,
      {
        allowedMenus: input.allowedMenus,
        visibleMemberIds: normalizedVisibleIds,
        isCategoryRestricted: nextIsCategoryRestricted,
        allowedCategoryIds: normalizedCategoryIds,
      },
    );

    if (!updated) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    return toMemberPermissionsDto(updated);
  }
}
