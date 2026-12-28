import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import {
  normalizeCurrency,
  normalizeEmail,
} from "@/modules/identity/domain/identity.types";
import type {
  AuthSessionDto,
  RegisterHouseholdDto,
} from "@/modules/identity/interface/auth.dto";
import { signAccessToken } from "@/shared/auth/jwt";
import { hashPassword } from "@/shared/auth/password";
import { ALL_MENUS } from "@/shared/auth/tenant-context";
import { ConflictError } from "@/shared/domain/errors";

export class RegisterHouseholdUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(input: RegisterHouseholdDto): Promise<AuthSessionDto> {
    const email = normalizeEmail(input.email);
    const existing = await this.identityRepository.findMemberByEmail(email);

    if (existing) {
      throw new ConflictError(
        "An account with this email already exists",
        "EMAIL_ALREADY_REGISTERED",
      );
    }

    const passwordHash = await hashPassword(input.password);
    const record = await this.identityRepository.createHouseholdWithOwner({
      householdName: input.householdName.trim(),
      baseCurrency: normalizeCurrency(input.baseCurrency),
      ownerName: input.name.trim(),
      ownerEmail: email,
      passwordHash,
      defaultAllowedMenus: [...ALL_MENUS],
    });

    const accessToken = await signAccessToken({
      sub: record.member.id,
      householdId: record.household.id,
      role: record.member.role,
    });

    return {
      accessToken,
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
        allowedMenus: record.permission?.allowedMenus ?? [...ALL_MENUS],
        visibleMemberIds: record.permission?.visibleMemberIds ?? [
          record.member.id,
        ],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      },
    };
  }
}
