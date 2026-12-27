import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  toMemberPermissionsDto,
  type MemberPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import { requireOwner } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError } from "@/shared/domain/errors";

export class GetMemberPermissionsUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    memberId: string,
  ): Promise<MemberPermissionsDto> {
    requireOwner(ctx);

    const record = await this.identityRepository.findMemberById(
      ctx.householdId,
      memberId,
    );
    if (!record) {
      throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    return toMemberPermissionsDto(record);
  }
}
