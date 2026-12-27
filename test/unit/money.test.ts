import { describe, expect, it } from "vitest";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

describe("Money Value Object", () => {
  it("avoids floating-point precision errors on addition and subtraction", () => {
    const a = Money.fromString("0.1");
    const b = Money.fromString("0.2");

    expect(a.add(b).toDecimalString()).toBe("0.30");
    expect(Money.fromString("1000000.00").subtract(Money.fromString("0.01")).toDecimalString()).toBe(
      "999999.99",
    );
  });

  it("formats negative values and sub-unit values accurately", () => {
    expect(Money.fromString("-0.05").toDecimalString()).toBe("-0.05");
    expect(Money.fromString("-1250.5").toDecimalString()).toBe("-1250.50");
    expect(Money.fromString("-0.00").toDecimalString()).toBe("0.00");
    expect(Money.fromString("-0.00").isZero()).toBe(true);
  });

  it("multiplies and divides with exact half-away-from-zero rounding", () => {
    // 10 lots * 100 shares * Rp 9,250 = Rp 9,250,000.00
    const sharePrice = Money.fromString("9250");
    expect(sharePrice.multiply(1000).toDecimalString()).toBe("9250000.00");

    // 100 / 3 = 33.33, 200 / 3 = 66.67
    expect(Money.fromString("100.00").divide(3).toDecimalString()).toBe("33.33");
    expect(Money.fromString("200.00").divide(3).toDecimalString()).toBe("66.67");

    // Half-away-from-zero on negative values
    expect(Money.fromString("-1.00").divide(200).toDecimalString()).toBe("-0.01");
    expect(Money.fromString("10.00").multiply("0.155").toDecimalString()).toBe(
      "1.55",
    );
  });

  it("supports comparisons, aggregation, and serialization", () => {
    const values = [
      Money.fromString("150000"),
      Money.fromNumber(25000.5),
      Money.fromDecimalLike({ toString: () => "4999.50" }),
    ];

    const total = Money.sum(values);
    expect(total.toDecimalString()).toBe("180000.00");
    expect(total.toMinorUnits()).toBe(18000000n);
    expect(total.toNumber()).toBe(180000);
    expect(JSON.stringify({ amount: total })).toBe('{"amount":"180000.00"}');

    expect(total.isPositive()).toBe(true);
    expect(total.negate().isNegative()).toBe(true);
    expect(total.negate().abs().equals(total)).toBe(true);
    expect(total.greaterThan(Money.zero())).toBe(true);
    expect(Money.zero().lessThanOrEqual(total)).toBe(true);
  });

  it("rejects invalid decimal strings, excess precision, non-finite numbers, and division by zero", () => {
    expect(() => Money.fromString("abc")).toThrow(ValidationError);
    expect(() => Money.fromString("10.123")).toThrow(ValidationError);
    expect(() => Money.fromNumber(Number.NaN)).toThrow(ValidationError);
    expect(() => Money.fromNumber(Number.POSITIVE_INFINITY)).toThrow(
      ValidationError,
    );
    expect(() => Money.fromString("100.00").divide(0)).toThrow(ValidationError);
  });
});
