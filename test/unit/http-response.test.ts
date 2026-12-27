import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ConflictError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors";
import { created, errorResponse, ok } from "@/shared/http/response";

describe("Standardized HTTP Response Envelope", () => {
  it("wraps success responses with optional meta", async () => {
    const res = ok({ id: "1" }, { meta: { page: 1, limit: 20, total: 1 } });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      data: { id: "1" },
      meta: { page: 1, limit: 20, total: 1 },
    });

    const createdRes = created({ id: "2" });
    expect(createdRes.status).toBe(201);
    await expect(createdRes.json()).resolves.toEqual({
      success: true,
      data: { id: "2" },
    });
  });

  it("maps AppError subclasses to standardized error envelopes", async () => {
    const res = errorResponse(
      new ConflictError("Email exists", "EMAIL_ALREADY_REGISTERED"),
    );
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      success: false,
      error: {
        code: "EMAIL_ALREADY_REGISTERED",
        message: "Email exists",
        details: [],
      },
    });

    const unauth = errorResponse(new UnauthorizedError("Missing token"));
    expect(unauth.status).toBe(401);

    const validation = errorResponse(
      new ValidationError("Bad input", [{ field: "amount", message: "Positive" }]),
    );
    expect(validation.status).toBe(400);
  });

  it("maps ZodError to 400 VALIDATION_ERROR with field details", async () => {
    const schema = z.object({ email: z.string().email() });
    const parsed = schema.safeParse({ email: "not-an-email" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const res = errorResponse(parsed.error);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details[0].field).toBe("email");
  });

  it("maps unexpected errors to 500 without leaking stack details", async () => {
    const res = errorResponse(new Error("sensitive db internals"));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
        details: [],
      },
    });
  });
});
