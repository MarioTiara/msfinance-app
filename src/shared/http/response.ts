import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, type ErrorDetail } from "@/shared/domain/errors";

export interface PaginationMeta {
  page?: number;
  limit?: number;
  total?: number;
  [key: string]: unknown;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details: ErrorDetail[];
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorBody;
}

export function ok<T>(
  data: T,
  options?: { status?: number; meta?: PaginationMeta },
): NextResponse<ApiSuccessResponse<T>> {
  const body: ApiSuccessResponse<T> =
    options?.meta !== undefined
      ? { success: true, data, meta: options.meta }
      : { success: true, data };

  return NextResponse.json(body, { status: options?.status ?? 200 });
}

export function created<T>(data: T): NextResponse<ApiSuccessResponse<T>> {
  return ok(data, { status: 201 });
}

export function errorResponse(error: unknown): NextResponse<ApiErrorResponse> {
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      },
      { status: error.statusCode },
    );
  }

  if (error instanceof ZodError) {
    const details: ErrorDetail[] = error.issues.map((issue) => ({
      field: issue.path.join(".") || undefined,
      message: issue.message,
    }));

    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details,
        },
      },
      { status: 400 },
    );
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INVALID_JSON",
          message: "Malformed JSON request body",
          details: [],
        },
      },
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
        details: [],
      },
    },
    { status: 500 },
  );
}
