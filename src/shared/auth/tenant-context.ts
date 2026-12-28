import { UnauthorizedError } from "@/shared/domain/errors";
import {
  AUTH_COOKIE_NAME,
  verifyAccessToken,
  type AuthMemberRole,
} from "./jwt";

export const ALL_MENUS = [
  "dashboard",
  "transactions",
  "budgets",
  "debt",
  "wealth",
  "analytics",
  "settings",
] as const;

export type MenuKey = (typeof ALL_MENUS)[number];

export function isValidMenuKey(value: string): value is MenuKey {
  return (ALL_MENUS as readonly string[]).includes(value);
}

export interface TenantContext {
  householdId: string;
  memberId: string;
  role: AuthMemberRole;
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted: boolean;
  allowedCategoryIds: string[];
}

export interface TenantMemberSnapshot {
  id: string;
  householdId: string;
  role: AuthMemberRole;
  isActive: boolean;
  allowedMenus: string[];
  visibleMemberIds: string[];
  isCategoryRestricted?: boolean;
  allowedCategoryIds?: string[];
}

export interface TenantMemberLookup {
  findMemberContext(
    householdId: string,
    memberId: string,
  ): Promise<TenantMemberSnapshot | null>;
}

function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      cookies.set(name, rawValue);
    }
  }

  return cookies;
}

/**
 * Dual-mode token extraction:
 * 1. `Authorization: Bearer <jwt>` (Flutter / API clients)
 * 2. `HttpOnly` session cookie `msfinance_session` (Next.js Web/PWA)
 */
export function extractAuthToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const cookieToken = cookies.get(AUTH_COOKIE_NAME);
  if (cookieToken && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  return null;
}

/**
 * Resolves the authenticated TenantContext strictly from the verified JWT token
 * and database membership record. Never trusts client-supplied householdId.
 */
export async function resolveTenantContext(
  request: Request,
  lookup: TenantMemberLookup,
): Promise<TenantContext> {
  const token = extractAuthToken(request);
  if (!token) {
    throw new UnauthorizedError("Authentication token is missing");
  }

  const payload = await verifyAccessToken(token);
  const member = await lookup.findMemberContext(
    payload.householdId,
    payload.sub,
  );

  if (!member || !member.isActive) {
    throw new UnauthorizedError("Authenticated member is inactive or not found");
  }

  // Defense-in-depth: confirm database tenant matches token tenant
  if (member.householdId !== payload.householdId) {
    throw new UnauthorizedError("Tenant mismatch detected");
  }

  const allowedMenus =
    member.role === "OWNER" ? [...ALL_MENUS] : member.allowedMenus;
  const isCategoryRestricted =
    member.role === "OWNER" ? false : Boolean(member.isCategoryRestricted);
  const allowedCategoryIds = isCategoryRestricted
    ? Array.from(new Set(member.allowedCategoryIds ?? []))
    : [];

  return {
    householdId: member.householdId,
    memberId: member.id,
    role: member.role,
    allowedMenus,
    visibleMemberIds: member.visibleMemberIds,
    isCategoryRestricted,
    allowedCategoryIds,
  };
}
