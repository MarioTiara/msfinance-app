import { ValidationError } from "./errors";

const SCALE = 2;
const SCALE_FACTOR = 100n;
const DECIMAL_STRING_REGEX = /^([+-])?(\d+)(?:\.(\d+))?$/;

interface ExactRational {
  numerator: bigint;
  denominator: bigint;
}

function parseExactRational(input: string | number): ExactRational {
  const raw = typeof input === "number" ? String(input) : input.trim();

  if (typeof input === "number" && !Number.isFinite(input)) {
    throw new ValidationError("Monetary factor must be a finite number");
  }

  // Handle scientific notation from JS numbers if any (e.g., 1e-4)
  if (/e/i.test(raw)) {
    const normalized = Number(raw).toFixed(10).replace(/\.?0+$/, "");
    return parseExactRational(normalized);
  }

  const match = DECIMAL_STRING_REGEX.exec(raw);
  if (!match) {
    throw new ValidationError(`Invalid decimal value: "${raw}"`);
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const intPart = match[2] ?? "0";
  const fracPart = match[3] ?? "";
  const denominator = 10n ** BigInt(fracPart.length);
  const numerator = sign * BigInt(`${intPart}${fracPart}`);

  return { numerator, denominator };
}

function divideHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new ValidationError("Division by zero is not allowed");
  }

  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;

  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;

  return negative ? -rounded : rounded;
}

/**
 * Exact fixed-point Money Value Object (scale = 2, matching PostgreSQL NUMERIC(18,2)).
 * Pure TypeScript — zero floating-point arithmetic, zero framework/ORM imports.
 */
export class Money {
  private readonly minorUnits: bigint;

  private constructor(minorUnits: bigint) {
    this.minorUnits = minorUnits === 0n ? 0n : minorUnits;
  }

  public static zero(): Money {
    return new Money(0n);
  }

  public static fromMinorUnits(minorUnits: bigint): Money {
    return new Money(minorUnits);
  }

  public static fromString(value: string): Money {
    const trimmed = value.trim();
    const match = DECIMAL_STRING_REGEX.exec(trimmed);
    if (!match) {
      throw new ValidationError(`Invalid money string: "${value}"`);
    }

    const sign = match[1] === "-" ? -1n : 1n;
    const intPart = match[2] ?? "0";
    const fracPart = match[3] ?? "";

    if (fracPart.length > SCALE) {
      throw new ValidationError(
        `Money value "${value}" exceeds maximum precision of ${SCALE} decimal places`,
      );
    }

    const paddedFrac = fracPart.padEnd(SCALE, "0");
    const minor = BigInt(intPart) * SCALE_FACTOR + BigInt(paddedFrac);
    return new Money(sign * minor);
  }

  public static fromNumber(value: number): Money {
    if (!Number.isFinite(value)) {
      throw new ValidationError("Money value must be a finite number");
    }
    const asString = String(value);
    if (/e/i.test(asString)) {
      const fixed = value.toFixed(SCALE);
      return Money.fromString(fixed);
    }
    return Money.fromString(asString);
  }

  public static fromDecimalLike(
    value: string | number | { toString(): string },
  ): Money {
    if (typeof value === "number") {
      return Money.fromNumber(value);
    }
    return Money.fromString(typeof value === "string" ? value : value.toString());
  }

  public static sum(values: readonly Money[]): Money {
    let total = 0n;
    for (const item of values) {
      total += item.minorUnits;
    }
    return new Money(total);
  }

  public add(other: Money): Money {
    return new Money(this.minorUnits + other.minorUnits);
  }

  public subtract(other: Money): Money {
    return new Money(this.minorUnits - other.minorUnits);
  }

  public multiply(factor: string | number): Money {
    const { numerator, denominator } = parseExactRational(factor);
    const scaled = this.minorUnits * numerator;
    return new Money(divideHalfAwayFromZero(scaled, denominator));
  }

  public divide(divisor: string | number): Money {
    const { numerator, denominator } = parseExactRational(divisor);
    if (numerator === 0n) {
      throw new ValidationError("Cannot divide Money by zero");
    }
    const scaled = this.minorUnits * denominator;
    return new Money(divideHalfAwayFromZero(scaled, numerator));
  }

  public negate(): Money {
    return new Money(-this.minorUnits);
  }

  public abs(): Money {
    return new Money(this.minorUnits < 0n ? -this.minorUnits : this.minorUnits);
  }

  public equals(other: Money): boolean {
    return this.minorUnits === other.minorUnits;
  }

  public isZero(): boolean {
    return this.minorUnits === 0n;
  }

  public isPositive(): boolean {
    return this.minorUnits > 0n;
  }

  public isNegative(): boolean {
    return this.minorUnits < 0n;
  }

  public greaterThan(other: Money): boolean {
    return this.minorUnits > other.minorUnits;
  }

  public greaterThanOrEqual(other: Money): boolean {
    return this.minorUnits >= other.minorUnits;
  }

  public lessThan(other: Money): boolean {
    return this.minorUnits < other.minorUnits;
  }

  public lessThanOrEqual(other: Money): boolean {
    return this.minorUnits <= other.minorUnits;
  }

  public toMinorUnits(): bigint {
    return this.minorUnits;
  }

  public toDecimalString(): string {
    const negative = this.minorUnits < 0n;
    const abs = negative ? -this.minorUnits : this.minorUnits;
    const whole = abs / SCALE_FACTOR;
    const frac = (abs % SCALE_FACTOR).toString().padStart(SCALE, "0");
    return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
  }

  public toNumber(): number {
    return Number(this.toDecimalString());
  }

  public toString(): string {
    return this.toDecimalString();
  }

  public toJSON(): string {
    return this.toDecimalString();
  }
}
