import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  toMemberWithPermissionsDto,
  type MemberWithPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import { canViewMember, requireMenuAccess } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, NotFoundError } from "@/shared/domain/errors";

export class GetMemberUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    memberId: string,
  ): Promise<MemberWithPermissionsDto> {
    requireMenuAccess(ctx, "settings");

    const record = await this.identityRepository.findMemberById(
      ctx.householdId,
      memberId,
    );

    if (!record) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    if (!canViewMember(ctx, record.member.id)) {
      throw new ForbiddenError(
        "You are not permitted to view this member",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    return toMemberWithPermissionsDto(record);
  }
}
