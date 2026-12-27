import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import { normalizeEmail } from "@/modules/identity/domain/identity.types";
import {
  toMemberWithPermissionsDto,
  type CreateMemberDto,
  type MemberWithPermissionsDto,
} from "@/modules/identity/interface/member.dto";
import { requireOwner } from "@/shared/auth/authorization";
import { hashPassword } from "@/shared/auth/password";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { ConflictError, ValidationError } from "@/shared/domain/errors";

export class CreateMemberUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateMemberDto,
  ): Promise<MemberWithPermissionsDto> {
    requireOwner(ctx);

    const email = normalizeEmail(input.email);
    const existing = await this.identityRepository.findMemberByEmail(email);
    if (existing) {
      throw new ConflictError(
        "An account with this email already exists",
        "EMAIL_ALREADY_REGISTERED",
      );
    }

    if (input.visibleMemberIds.length > 0) {
      const existingIds = await this.identityRepository.findExistingMemberIds(
        ctx.householdId,
        input.visibleMemberIds,
      );
      if (existingIds.length !== input.visibleMemberIds.length) {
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

    const passwordHash = await hashPassword(input.password);
    const created = await this.identityRepository.createMember({
      householdId: ctx.householdId,
      name: input.name.trim(),
      email,
      passwordHash,
      allowedMenus: input.allowedMenus,
      visibleMemberIds: input.visibleMemberIds,
    });

    return toMemberWithPermissionsDto(created);
  }
}
