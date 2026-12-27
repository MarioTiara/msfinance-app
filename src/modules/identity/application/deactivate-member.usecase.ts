import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  toMemberWithPermissionsDto,
  type MemberWithPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import { requireOwner } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError, ValidationError } from "@/shared/domain/errors";

export class DeactivateMemberUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    memberId: string,
  ): Promise<MemberWithPermissionsDto> {
    requireOwner(ctx);

    const existing = await this.identityRepository.findMemberById(
      ctx.householdId,
      memberId,
    );
    if (!existing) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    if (existing.member.id === ctx.memberId) {
      throw new ValidationError(
        "Household owner cannot deactivate their own account",
        [],
        "CANNOT_DEACTIVATE_SELF",
      );
    }

    const updated = await this.identityRepository.updateMember(
      ctx.householdId,
      memberId,
      { isActive: false },
    );

    if (!updated) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    return toMemberWithPermissionsDto(updated);
  }
}
