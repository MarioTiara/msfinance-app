import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as logoutPost } from "@/app/api/v1/auth/logout/route";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { AUTH_COOKIE_NAME, signAccessToken } from "@/shared/auth/jwt";
import { prisma } from "@/shared/db/prisma";

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error("Expected Set-Cookie header");
  }
  const match = new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`).exec(setCookieHeader);
  if (!match?.[1]) {
    throw new Error(`Cookie ${AUTH_COOKIE_NAME} not found in Set-Cookie header`);
  }
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

describe("Auth API & Multi-Tenant Isolation (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("registers a household + owner, persists permissions, and sets HttpOnly cookie", async () => {
    const res = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", {
        householdName: "Keluarga Pratama",
        baseCurrency: "IDR",
        name: "Mario Pratama",
        email: "Mario@Example.com",
        password: "Password123!",
      }),
    );

    expect(res.status).toBe(201);
    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(setCookie?.toLowerCase()).toContain("httponly");

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.household.name).toBe("Keluarga Pratama");
    expect(body.data.household.baseCurrency).toBe("IDR");
    expect(body.data.member.email).toBe("mario@example.com");
    expect(body.data.member.role).toBe("OWNER");
    expect(body.data.permissions.allowedMenus).toContain("dashboard");
    expect(body.data.permissions.visibleMemberIds).toEqual([
      body.data.member.id,
    ]);
    expect(typeof body.data.accessToken).toBe("string");

    const dbMember = await prisma.householdMember.findUnique({
      where: { id: body.data.member.id },
      include: { household: true, permission: true },
    });
    expect(dbMember).not.toBeNull();
    expect(dbMember?.household.id).toBe(body.data.household.id);
    expect(dbMember?.permission).not.toBeNull();
  });

  it("rejects duplicate email registration with 409 and invalid payload with 400", async () => {
    const payload = {
      householdName: "Family One",
      name: "Owner One",
      email: "dup@example.com",
      password: "Password123!",
    };

    const first = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", payload),
    );
    expect(first.status).toBe(201);

    const duplicate = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", payload),
    );
    expect(duplicate.status).toBe(409);
    const dupBody = await duplicate.json();
    expect(dupBody.success).toBe(false);
    expect(dupBody.error.code).toBe("EMAIL_ALREADY_REGISTERED");

    const invalid = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", {
        householdName: "A",
        name: "",
        email: "bad-email",
        password: "123",
      }),
    );
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json();
    expect(invalidBody.success).toBe(false);
    expect(invalidBody.error.code).toBe("VALIDATION_ERROR");
    expect(invalidBody.error.details.length).toBeGreaterThan(0);
  });

  it("supports login, dual-mode /me (Bearer JWT + HttpOnly Cookie), and logout", async () => {
    await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", {
        householdName: "Family Auth",
        name: "Auth Owner",
        email: "auth@example.com",
        password: "StrongPassword1!",
      }),
    );

    const badLogin = await loginPost(
      jsonRequest("http://localhost/api/v1/auth/login", "POST", {
        email: "auth@example.com",
        password: "WrongPassword!",
      }),
    );
    expect(badLogin.status).toBe(401);
    const badLoginBody = await badLogin.json();
    expect(badLoginBody.error.code).toBe("INVALID_CREDENTIALS");

    const goodLogin = await loginPost(
      jsonRequest("http://localhost/api/v1/auth/login", "POST", {
        email: "AUTH@example.com",
        password: "StrongPassword1!",
      }),
    );
    expect(goodLogin.status).toBe(200);
    const cookieHeader = extractSessionCookie(
      goodLogin.headers.get("set-cookie"),
    );
    const loginBody = await goodLogin.json();
    const token: string = loginBody.data.accessToken;

    // 1. Bearer token auth (Flutter / API client mode)
    const meBearer = await meGet(
      new Request("http://localhost/api/v1/auth/me", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(meBearer.status).toBe(200);
    const meBearerBody = await meBearer.json();
    expect(meBearerBody.data.member.email).toBe("auth@example.com");

    // 2. HttpOnly cookie auth (Web / PWA mode)
    const meCookie = await meGet(
      new Request("http://localhost/api/v1/auth/me", {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(meCookie.status).toBe(200);
    const meCookieBody = await meCookie.json();
    expect(meCookieBody.data.household.id).toBe(loginBody.data.household.id);

    // 3. Unauthenticated request rejected
    const meAnon = await meGet(new Request("http://localhost/api/v1/auth/me"));
    expect(meAnon.status).toBe(401);

    // 4. Logout clears cookie
    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    const clearedCookie = logoutRes.headers.get("set-cookie");
    expect(clearedCookie).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(clearedCookie).toContain("Max-Age=0");
    await expect(logoutRes.json()).resolves.toEqual({
      success: true,
      data: { loggedOut: true },
    });
  });

  it("enforces strict household_id isolation across two households", async () => {
    const regA = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", {
        householdName: "Household A",
        name: "Owner A",
        email: "owner-a@example.com",
        password: "PasswordA123!",
      }),
    );
    const bodyA = await regA.json();

    const regB = await registerPost(
      jsonRequest("http://localhost/api/v1/auth/register", "POST", {
        householdName: "Household B",
        name: "Owner B",
        email: "owner-b@example.com",
        password: "PasswordB123!",
        // Attempt to inject Household A's id during registration
        householdId: bodyA.data.household.id,
        household_id: bodyA.data.household.id,
      }),
    );
    const bodyB = await regB.json();

    // Registration must always create an isolated household, never attach to Household A
    expect(bodyB.data.household.id).not.toBe(bodyA.data.household.id);

    // Client-supplied householdId query params & headers on /me must be ignored
    const spoofedMe = await meGet(
      new Request(
        `http://localhost/api/v1/auth/me?householdId=${bodyB.data.household.id}&household_id=${bodyB.data.household.id}`,
        {
          headers: {
            authorization: `Bearer ${bodyA.data.accessToken}`,
            "x-household-id": bodyB.data.household.id,
          },
        },
      ),
    );
    expect(spoofedMe.status).toBe(200);
    const spoofedBody = await spoofedMe.json();
    expect(spoofedBody.data.household.id).toBe(bodyA.data.household.id);
    expect(spoofedBody.data.member.id).toBe(bodyA.data.member.id);

    // Repository-level tenant scoping prevents reading Member B using Household A's ID
    const crossTenantLookup = await identityRepository.findMemberById(
      bodyA.data.household.id,
      bodyB.data.member.id,
    );
    expect(crossTenantLookup).toBeNull();

    // Forged JWT combining Household A + Member B must fail with 401
    const crossTenantJwt = await signAccessToken({
      sub: bodyB.data.member.id,
      householdId: bodyA.data.household.id,
      role: "OWNER",
    });
    const forgedMe = await meGet(
      new Request("http://localhost/api/v1/auth/me", {
        headers: { authorization: `Bearer ${crossTenantJwt}` },
      }),
    );
    expect(forgedMe.status).toBe(401);
  });
});
