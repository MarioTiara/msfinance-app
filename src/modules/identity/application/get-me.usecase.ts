import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import type { AuthMeDto } from "@/modules/identity/interface/auth.dto";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { UnauthorizedError } from "@/shared/domain/errors";

export class GetMeUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(ctx: TenantContext): Promise<AuthMeDto> {
    const record = await this.identityRepository.findMemberById(
      ctx.householdId,
      ctx.memberId,
    );

    if (!record || !record.member.isActive) {
      throw new UnauthorizedError("Authenticated member not found or inactive");
    }

    return {
      household: {
        id: record.household.id,
        name: record.household.name,
        baseCurrency: record.household.baseCurrency,
      },
      member: {
        id: record.member.id,
        householdId: record.member.householdId,
        email: record.member.email,
        name: record.member.name,
        role: record.member.role,
        isActive: record.member.isActive,
      },
      permissions: {
        allowedMenus: ctx.allowedMenus,
        visibleMemberIds: ctx.visibleMemberIds,
        isCategoryRestricted: ctx.isCategoryRestricted,
        allowedCategoryIds: ctx.allowedCategoryIds,
      },
    };
  }
}
