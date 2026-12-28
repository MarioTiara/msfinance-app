import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import { normalizeEmail } from "@/modules/identity/domain/identity.types";
import type {
  AuthSessionDto,
  LoginDto,
} from "@/modules/identity/interface/auth.dto";
import { signAccessToken } from "@/shared/auth/jwt";
import { verifyPassword } from "@/shared/auth/password";
import { ALL_MENUS } from "@/shared/auth/tenant-context";
import { UnauthorizedError } from "@/shared/domain/errors";

export class LoginUseCase {
  constructor(private readonly identityRepository: IdentityRepository) {}

  public async execute(input: LoginDto): Promise<AuthSessionDto> {
    const email = normalizeEmail(input.email);
    const record = await this.identityRepository.findMemberByEmail(email);

    if (!record || !record.member.isActive || !record.member.passwordHash) {
      throw new UnauthorizedError(
        "Invalid email or password",
        "INVALID_CREDENTIALS",
      );
    }

    const passwordValid = await verifyPassword(
      input.password,
      record.member.passwordHash,
    );

    if (!passwordValid) {
      throw new UnauthorizedError(
        "Invalid email or password",
        "INVALID_CREDENTIALS",
      );
    }

    const accessToken = await signAccessToken({
      sub: record.member.id,
      householdId: record.household.id,
      role: record.member.role,
    });

    const isOwner = record.member.role === "OWNER";
    const allowedMenus = isOwner
      ? [...ALL_MENUS]
      : (record.permission?.allowedMenus ?? []);
    const isCategoryRestricted = isOwner
      ? false
      : (record.permission?.isCategoryRestricted ?? false);
    const allowedCategoryIds = isCategoryRestricted
      ? (record.permission?.allowedCategoryIds ?? [])
      : [];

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
        allowedMenus,
        visibleMemberIds: record.permission?.visibleMemberIds ?? [
          record.member.id,
        ],
        isCategoryRestricted,
        allowedCategoryIds,
      },
    };
  }
}
