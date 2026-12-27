import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  toMemberWithPermissionsDto,
  type ListMembersQueryDto,
  type MemberWithPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import {
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";

export class ListMembersUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListMembersQueryDto,
  ): Promise<MemberWithPermissionsDto[]> {
    requireMenuAccess(ctx, "settings");

    const memberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);

    const records = await this.identityRepository.listMembers(ctx.householdId, {
      memberIds,
      includeInactive: query?.includeInactive ?? false,
    });

    return records.map(toMemberWithPermissionsDto);
  }
}
