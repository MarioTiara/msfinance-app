import { timingSafeEqual } from "crypto";
import { AppError, UnauthorizedError } from "@/shared/domain/errors";

/**
 * Verifies the `Authorization: Bearer <CRON_SECRET>` header for `/api/v1/cron/*`
 * endpoints using constant-time comparison.
 */
export function requireCronSecret(request: Request): void {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret || configuredSecret.trim().length === 0) {
    throw new AppError(
      "CRON_CONFIG_ERROR",
      "CRON_SECRET environment variable is not configured",
      500,
    );
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader) {
    throw new UnauthorizedError(
      "Cron authorization header is missing",
      "CRON_UNAUTHORIZED",
    );
  }

  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const providedToken = match?.[1]?.trim();
  if (!providedToken) {
    throw new UnauthorizedError(
      "Invalid cron authorization header format",
      "CRON_UNAUTHORIZED",
    );
  }

  const expectedBytes = Buffer.from(configuredSecret.trim(), "utf8");
  const providedBytes = Buffer.from(providedToken, "utf8");

  if (
    expectedBytes.length !== providedBytes.length ||
    !timingSafeEqual(expectedBytes, providedBytes)
  ) {
    throw new UnauthorizedError(
      "Invalid cron authorization token",
      "CRON_UNAUTHORIZED",
    );
  }
}
