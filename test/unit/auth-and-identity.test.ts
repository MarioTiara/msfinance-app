import { describe, expect, it, vi } from "vitest";
import { GetMeUseCase } from "@/modules/identity/application/get-me.usecase";
import { LoginUseCase } from "@/modules/identity/application/login.usecase";
import { RegisterHouseholdUseCase } from "@/modules/identity/application/register-household.usecase";
import type { IdentityRepository } from "@/modules/identity/domain/identity.repository";
import type { HouseholdMemberRecord } from "@/modules/identity/domain/identity.types";
import { RegisterHouseholdSchema } from "@/modules/identity/interface/auth.dto";
import {
  AUTH_COOKIE_NAME,
  signAccessToken,
  verifyAccessToken,
} from "@/shared/auth/jwt";
import { hashPassword, verifyPassword } from "@/shared/auth/password";
import {
  ALL_MENUS,
  extractAuthToken,
  resolveTenantContext,
  type TenantMemberLookup,
} from "@/shared/auth/tenant-context";
import { ConflictError, UnauthorizedError } from "@/shared/domain/errors";

function createMockRecord(
  overrides?: Partial<{
    householdId: string;
    memberId: string;
    email: string;
    role: "OWNER" | "MEMBER";
    isActive: boolean;
    passwordHash: string | null;
    allowedMenus: string[];
    visibleMemberIds: string[];
  }>,
): HouseholdMemberRecord {
  const now = new Date();
  const householdId = overrides?.householdId ?? "hh_a";
  const memberId = overrides?.memberId ?? "mem_a";
  const role = overrides?.role ?? "OWNER";

  return {
    household: {
      id: householdId,
      name: "Keluarga A",
      baseCurrency: "IDR",
      createdAt: now,
      updatedAt: now,
    },
    member: {
      id: memberId,
      householdId,
      email: overrides?.email ?? "owner@example.com",
      name: "Owner A",
      passwordHash:
        overrides && "passwordHash" in overrides
          ? (overrides.passwordHash ?? null)
          : "hashed",
      role,
      isActive: overrides?.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    },
    permission: {
      id: "perm_a",
      householdId,
      memberId,
      allowedMenus: overrides?.allowedMenus ?? [...ALL_MENUS],
      visibleMemberIds: overrides?.visibleMemberIds ?? [memberId],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
      updatedAt: now,
    },
  };
}

describe("Password hashing & JWT utilities", () => {
  it("hashes and verifies passwords with bcrypt", async () => {
    const hash = await hashPassword("SuperSecret123!");
    expect(hash).not.toBe("SuperSecret123!");
    expect(hash.startsWith("$2")).toBe(true);
    await expect(verifyPassword("SuperSecret123!", hash)).resolves.toBe(true);
    await expect(verifyPassword("WrongPassword", hash)).resolves.toBe(false);
  });

  it("signs and verifies JWT payloads and rejects tampered tokens", async () => {
    const token = await signAccessToken({
      sub: "mem_123",
      householdId: "hh_456",
      role: "OWNER",
    });

    const payload = await verifyAccessToken(token);
    expect(payload).toEqual({
      sub: "mem_123",
      householdId: "hh_456",
      role: "OWNER",
    });

    const tampered = `${token.slice(0, -4)}xxxx`;
    await expect(verifyAccessToken(tampered)).rejects.toThrow(UnauthorizedError);
  });
});

describe("Dual-mode token extraction & TenantContext resolver", () => {
  it("extracts token from Bearer header first, then HttpOnly cookie", () => {
    const bearerReq = new Request("http://localhost/api/v1/auth/me", {
      headers: {
        authorization: "Bearer bearer_tok",
        cookie: `${AUTH_COOKIE_NAME}=cookie_tok`,
      },
    });
    expect(extractAuthToken(bearerReq)).toBe("bearer_tok");

    const cookieReq = new Request("http://localhost/api/v1/auth/me", {
      headers: {
        cookie: `other=1; ${AUTH_COOKIE_NAME}=cookie_tok`,
      },
    });
    expect(extractAuthToken(cookieReq)).toBe("cookie_tok");

    const anonReq = new Request("http://localhost/api/v1/auth/me");
    expect(extractAuthToken(anonReq)).toBeNull();
  });

  it("derives TenantContext strictly from verified token and ignores client-supplied householdId", async () => {
    const token = await signAccessToken({
      sub: "mem_a",
      householdId: "hh_a",
      role: "MEMBER",
    });

    const lookup: TenantMemberLookup = {
      findMemberContext: vi.fn().mockResolvedValue({
        id: "mem_a",
        householdId: "hh_a",
        role: "MEMBER",
        isActive: true,
        allowedMenus: ["dashboard", "transactions"],
        visibleMemberIds: ["mem_a"],
      }),
    };

    const request = new Request(
      "http://localhost/api/v1/auth/me?householdId=hh_evil&household_id=hh_evil",
      {
        headers: {
          authorization: `Bearer ${token}`,
          "x-household-id": "hh_evil",
        },
      },
    );

    const ctx = await resolveTenantContext(request, lookup);
    expect(lookup.findMemberContext).toHaveBeenCalledWith("hh_a", "mem_a");
    expect(ctx).toEqual({
      householdId: "hh_a",
      memberId: "mem_a",
      role: "MEMBER",
      allowedMenus: ["dashboard", "transactions"],
      visibleMemberIds: ["mem_a"],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
    });
  });

  it("rejects inactive members or tenant mismatches", async () => {
    const token = await signAccessToken({
      sub: "mem_a",
      householdId: "hh_a",
      role: "OWNER",
    });

    const inactiveLookup: TenantMemberLookup = {
      findMemberContext: vi.fn().mockResolvedValue({
        id: "mem_a",
        householdId: "hh_a",
        role: "OWNER",
        isActive: false,
        allowedMenus: [...ALL_MENUS],
        visibleMemberIds: ["mem_a"],
      }),
    };

    const req = new Request("http://localhost/api/v1/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });

    await expect(resolveTenantContext(req, inactiveLookup)).rejects.toThrow(
      UnauthorizedError,
    );
  });
});

function createMockIdentityRepo(
  overrides?: Partial<IdentityRepository>,
): IdentityRepository {
  return {
    findMemberByEmail: vi.fn().mockResolvedValue(null),
    findMemberById: vi.fn().mockResolvedValue(null),
    listMembers: vi.fn().mockResolvedValue([]),
    findExistingMemberIds: vi.fn().mockResolvedValue([]),
    findExistingCategoryIds: vi.fn().mockResolvedValue([]),
    createHouseholdWithOwner: vi.fn(),
    createMember: vi.fn(),
    updateMember: vi.fn(),
    updateMemberPermissions: vi.fn(),
    ...overrides,
  };
}

describe("Identity Use Cases (unit)", () => {
  it("strips client-supplied householdId in RegisterHouseholdSchema and registers owner", async () => {
    const parsed = RegisterHouseholdSchema.parse({
      householdName: "  Pratama Family  ",
      baseCurrency: "idr",
      name: "Mario",
      email: "  MARIO@Example.com ",
      password: "Password123!",
      householdId: "hh_injected",
      role: "MEMBER",
    });

    expect("householdId" in parsed).toBe(false);
    expect(parsed.baseCurrency).toBe("IDR");

    const record = createMockRecord({
      householdId: "hh_new",
      memberId: "mem_new",
      email: "mario@example.com",
    });

    const repo = createMockIdentityRepo({
      findMemberByEmail: vi.fn().mockResolvedValue(null),
      createHouseholdWithOwner: vi.fn().mockResolvedValue(record),
    });

    const useCase = new RegisterHouseholdUseCase(repo);
    const result = await useCase.execute(parsed);

    expect(repo.findMemberByEmail).toHaveBeenCalledWith("mario@example.com");
    expect(repo.createHouseholdWithOwner).toHaveBeenCalledOnce();
    expect(result.household.id).toBe("hh_new");
    expect(result.member.role).toBe("OWNER");
    expect(result.accessToken.length).toBeGreaterThan(20);
  });

  it("rejects duplicate email registration with ConflictError", async () => {
    const repo = createMockIdentityRepo({
      findMemberByEmail: vi.fn().mockResolvedValue(createMockRecord()),
    });

    const useCase = new RegisterHouseholdUseCase(repo);
    await expect(
      useCase.execute({
        householdName: "Family B",
        baseCurrency: "IDR",
        name: "Budi",
        email: "owner@example.com",
        password: "Password123!",
      }),
    ).rejects.toThrow(ConflictError);
  });

  it("authenticates valid credentials and rejects wrong passwords in LoginUseCase", async () => {
    const passwordHash = await hashPassword("ValidPass123!");
    const repo = createMockIdentityRepo({
      findMemberByEmail: vi
        .fn()
        .mockResolvedValue(createMockRecord({ passwordHash })),
    });

    const useCase = new LoginUseCase(repo);
    const session = await useCase.execute({
      email: "OWNER@example.com",
      password: "ValidPass123!",
    });
    expect(session.member.email).toBe("owner@example.com");

    await expect(
      useCase.execute({
        email: "owner@example.com",
        password: "WrongPassword",
      }),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("queries GetMeUseCase strictly with TenantContext householdId and memberId", async () => {
    const record = createMockRecord({ householdId: "hh_a", memberId: "mem_a" });
    const repo = createMockIdentityRepo({
      findMemberById: vi.fn().mockResolvedValue(record),
    });

    const useCase = new GetMeUseCase(repo);
    const result = await useCase.execute({
      householdId: "hh_a",
      memberId: "mem_a",
      role: "OWNER",
      allowedMenus: [...ALL_MENUS],
      visibleMemberIds: ["mem_a"],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
    });

    expect(repo.findMemberById).toHaveBeenCalledWith("hh_a", "mem_a");
    expect(result.household.id).toBe("hh_a");
    expect(result.member.id).toBe("mem_a");
  });
});
