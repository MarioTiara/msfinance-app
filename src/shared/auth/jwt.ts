import { SignJWT, jwtVerify } from "jose";
import { AppError, UnauthorizedError } from "@/shared/domain/errors";

export type AuthMemberRole = "OWNER" | "MEMBER";

export interface AuthTokenPayload {
  sub: string;
  householdId: string;
  role: AuthMemberRole;
}

export const AUTH_COOKIE_NAME = "msfinance_session";
export const ACCESS_TOKEN_EXPIRY_SECONDS = 60 * 60 * 24 * 7; // 7 days
const JWT_ISSUER = "msfinance";
const JWT_AUDIENCE = "msfinance-api";

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 8) {
    throw new AppError(
      "AUTH_CONFIG_ERROR",
      "JWT_SECRET environment variable must be configured with at least 8 characters",
      500,
    );
  }
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(
  payload: AuthTokenPayload,
): Promise<string> {
  const secret = getJwtSecretBytes();

  return new SignJWT({
    householdId: payload.householdId,
    role: payload.role,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(payload.sub)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_EXPIRY_SECONDS}s`)
    .sign(secret);
}

export async function verifyAccessToken(
  token: string,
): Promise<AuthTokenPayload> {
  const secret = getJwtSecretBytes();

  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ["HS256"],
    });

    const sub = typeof payload.sub === "string" ? payload.sub : "";
    const householdId =
      typeof payload.householdId === "string" ? payload.householdId : "";
    const role = payload.role;

    if (!sub || !householdId || (role !== "OWNER" && role !== "MEMBER")) {
      throw new UnauthorizedError("Invalid token payload", "INVALID_TOKEN");
    }

    return { sub, householdId, role };
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof AppError) {
      throw error;
    }
    throw new UnauthorizedError(
      "Invalid or expired authentication token",
      "INVALID_TOKEN",
    );
  }
}

export function buildSessionCookieOptions(): {
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ACCESS_TOKEN_EXPIRY_SECONDS,
  };
}

export function clearSessionCookieOptions(): {
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };
}
