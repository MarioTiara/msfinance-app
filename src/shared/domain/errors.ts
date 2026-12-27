export interface ErrorDetail {
  field?: string;
  message: string;
}

export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details: ErrorDetail[];

  constructor(
    code: string,
    message: string,
    statusCode: number,
    details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(
    message = "Validation failed",
    details: ErrorDetail[] = [],
    code = "VALIDATION_ERROR",
  ) {
    super(code, message, 400, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(
    message = "Authentication required",
    code = "UNAUTHORIZED",
  ) {
    super(code, message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = "You do not have permission to perform this action",
    code = "FORBIDDEN",
  ) {
    super(code, message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found", code = "NOT_FOUND") {
    super(code, message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource already exists", code = "CONFLICT") {
    super(code, message, 409);
  }
}
