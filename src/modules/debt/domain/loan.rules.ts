import { ConflictError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  ComputedLoanCreationPlan,
  GeneratedInstallmentSpec,
  LoanEntity,
  LoanInstallmentEntity,
  LoanPaymentScheme,
  LoanStatus,
  LoanType,
  LoanWithInstallmentsEntity,
} from "./loan.entity";

const MAX_TENOR_MONTHS = 600;
const INTEREST_RATE_REGEX = /^\d{1,3}(?:\.\d{1,2})?$/;

/**
 * Splits a non-negative Money amount into `count` exact parts (scale = 2)
 * such that:
 * - sum(parts) === amount (zero penny drift)
 * - every part >= 0
 * - max(parts) - min(parts) <= 0.01
 *
 * Any remainder minor units are distributed (+0.01 each) across the final
 * `remainder` installments so the base payment stays consistent up front
 * and the final settlement installment(s) absorb the exact rounding cent.
 */
export function splitMoneyEqually(amount: Money, count: number): Money[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new ValidationError(
      "Installment count must be a positive integer",
      [{ field: "tenorMonth", message: "Must be an integer >= 1" }],
      "INVALID_TENOR",
    );
  }

  if (amount.isNegative()) {
    throw new ValidationError(
      "Amount to split cannot be negative",
      [{ field: "amount", message: "Amount must be >= 0" }],
    );
  }

  const totalMinor = amount.toMinorUnits();
  const divisor = BigInt(count);
  const baseMinor = totalMinor / divisor;
  const remainder = Number(totalMinor % divisor);
  const firstAdjustedIndex = count - remainder;

  const parts: Money[] = [];
  for (let i = 0; i < count; i++) {
    const minor = i >= firstAdjustedIndex ? baseMinor + 1n : baseMinor;
    parts.push(Money.fromMinorUnits(minor));
  }

  return parts;
}

/**
 * Adds `monthsToAdd` calendar months in UTC to `baseDate` and clamps the
 * day-of-month to `desiredDay` (respecting 28/29/30/31-day months).
 */
export function addMonthsClamped(
  baseDate: Date,
  monthsToAdd: number,
  desiredDay: number,
): Date {
  const totalMonths =
    baseDate.getUTCFullYear() * 12 + baseDate.getUTCMonth() + monthsToAdd;
  const year = Math.floor(totalMonths / 12);
  const month = totalMonths % 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(desiredDay, 1), daysInMonth);

  return new Date(Date.UTC(year, month, clampedDay, 0, 0, 0, 0));
}

export function normalizeInterestRate(
  raw: string | number | null | undefined,
): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  const trimmed =
    typeof raw === "number"
      ? Number.isFinite(raw)
        ? raw.toFixed(2)
        : "NaN"
      : raw.trim();

  if (!INTEREST_RATE_REGEX.test(trimmed)) {
    throw new ValidationError(
      "interestRate must be a non-negative decimal with up to 2 decimal places",
      [
        {
          field: "interestRate",
          message: "Must be a valid percentage (e.g., 12.50)",
        },
      ],
      "INVALID_INTEREST_RATE",
    );
  }

  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw new ValidationError(
      "interestRate must be between 0.00 and 100.00",
      [
        {
          field: "interestRate",
          message: "Must be between 0 and 100",
        },
      ],
      "INVALID_INTEREST_RATE",
    );
  }

  const [whole, frac = ""] = trimmed.split(".");
  return `${BigInt(whole ?? "0").toString()}.${frac.padEnd(2, "0")}`;
}

export interface BuildLoanCreationPlanInput {
  type: LoanType;
  paymentScheme: LoanPaymentScheme;
  accountId: string | null;
  principalAmount: Money;
  totalPayable: Money | null;
  tenorMonth: number | null;
  installmentAmount: Money | null;
  interestRate: string | number | null;
  dueDay: number | null;
  dueDate: Date | null;
  startDate: Date;
}

export function buildLoanCreationPlan(
  input: BuildLoanCreationPlanInput,
): ComputedLoanCreationPlan {
  if (!input.principalAmount.isPositive()) {
    throw new ValidationError(
      "principalAmount must be greater than 0",
      [{ field: "principalAmount", message: "Must be > 0" }],
      "INVALID_PRINCIPAL_AMOUNT",
    );
  }

  if (
    input.dueDay !== null &&
    (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31)
  ) {
    throw new ValidationError(
      "dueDay must be an integer between 1 and 31",
      [{ field: "dueDay", message: "Must be between 1 and 31" }],
      "INVALID_DUE_DAY",
    );
  }

  const normalizedInterestRate = normalizeInterestRate(input.interestRate);
  const isCreditCardScheme =
    input.paymentScheme === "CC_FULL" ||
    input.paymentScheme === "CC_INSTALLMENT";

  if (isCreditCardScheme) {
    if (input.type !== "CREDIT_CARD") {
      throw new ValidationError(
        `paymentScheme "${input.paymentScheme}" requires loan type "CREDIT_CARD"`,
        [
          {
            field: "type",
            message: 'Must be "CREDIT_CARD" for credit card payment schemes',
          },
        ],
        "LOAN_SCHEME_TYPE_MISMATCH",
      );
    }
    if (!input.accountId) {
      throw new ValidationError(
        "Credit card loans require a linked credit card accountId",
        [{ field: "accountId", message: "Required for CREDIT_CARD loans" }],
        "CREDIT_CARD_ACCOUNT_REQUIRED",
      );
    }
  } else {
    if (input.type === "CREDIT_CARD") {
      throw new ValidationError(
        'Loan type "CREDIT_CARD" must use paymentScheme "CC_FULL" or "CC_INSTALLMENT"',
        [
          {
            field: "paymentScheme",
            message: 'Use "CC_FULL" or "CC_INSTALLMENT" for CREDIT_CARD loans',
          },
        ],
        "LOAN_SCHEME_TYPE_MISMATCH",
      );
    }
    if (input.accountId !== null) {
      throw new ValidationError(
        "accountId is only supported for CREDIT_CARD loans",
        [
          {
            field: "accountId",
            message: "Only allowed when type is CREDIT_CARD",
          },
        ],
        "ACCOUNT_ONLY_FOR_CREDIT_CARD",
      );
    }
  }

  // Resolve tenorMonth per paymentScheme
  let tenorMonth: number;
  if (input.paymentScheme === "CC_FULL") {
    if (input.tenorMonth !== null && input.tenorMonth !== 1) {
      throw new ValidationError(
        'CC_FULL loans must have tenorMonth equal to 1',
        [{ field: "tenorMonth", message: "Must be 1 for CC_FULL" }],
        "INVALID_TENOR",
      );
    }
    tenorMonth = 1;
  } else {
    if (
      input.tenorMonth === null ||
      !Number.isInteger(input.tenorMonth) ||
      input.tenorMonth < 1 ||
      input.tenorMonth > MAX_TENOR_MONTHS
    ) {
      throw new ValidationError(
        `tenorMonth must be an integer between 1 and ${MAX_TENOR_MONTHS}`,
        [
          {
            field: "tenorMonth",
            message: `Must be an integer between 1 and ${MAX_TENOR_MONTHS}`,
          },
        ],
        "INVALID_TENOR",
      );
    }
    tenorMonth = input.tenorMonth;
  }

  // Resolve totalPayable and installmentAmount
  if (input.installmentAmount !== null && !input.installmentAmount.isPositive()) {
    throw new ValidationError(
      "installmentAmount must be greater than 0",
      [{ field: "installmentAmount", message: "Must be > 0" }],
      "INVALID_INSTALLMENT_AMOUNT",
    );
  }

  let totalPayable: Money;
  if (input.totalPayable !== null) {
    totalPayable = input.totalPayable;
  } else if (input.installmentAmount !== null) {
    totalPayable = input.installmentAmount.multiply(tenorMonth);
  } else {
    totalPayable = input.principalAmount;
  }

  if (totalPayable.lessThan(input.principalAmount)) {
    throw new ValidationError(
      "totalPayable cannot be less than principalAmount",
      [
        {
          field: "totalPayable",
          message: "Must be greater than or equal to principalAmount",
        },
      ],
      "INVALID_TOTAL_PAYABLE",
    );
  }

  const computedInstallmentAmount = totalPayable.divide(tenorMonth);

  if (input.installmentAmount !== null) {
    const diff = input.installmentAmount
      .subtract(computedInstallmentAmount)
      .abs();
    // Allow at most 0.01 difference for rounded user-supplied installmentAmount
    if (diff.greaterThan(Money.fromMinorUnits(1n))) {
      throw new ValidationError(
        "installmentAmount does not match totalPayable / tenorMonth",
        [
          {
            field: "installmentAmount",
            message: `Expected approximately ${computedInstallmentAmount.toDecimalString()} for totalPayable / tenorMonth`,
          },
        ],
        "INSTALLMENT_AMOUNT_MISMATCH",
      );
    }
  }

  const installmentAmount = input.installmentAmount ?? computedInstallmentAmount;
  const totalInterest = totalPayable.subtract(input.principalAmount);

  const principalParts = splitMoneyEqually(input.principalAmount, tenorMonth);
  const interestParts = splitMoneyEqually(totalInterest, tenorMonth);

  const resolvedDueDay =
    input.dueDay ??
    (input.dueDate !== null
      ? input.dueDate.getUTCDate()
      : input.startDate.getUTCDate());

  const installments: GeneratedInstallmentSpec[] = [];
  for (let i = 0; i < tenorMonth; i++) {
    const installmentNo = i + 1;
    const principalPart = principalParts[i]!;
    const interestPart = interestParts[i]!;
    const totalPart = principalPart.add(interestPart);

    let installmentDueDate: Date;
    if (input.dueDate !== null) {
      installmentDueDate =
        i === 0
          ? new Date(
              Date.UTC(
                input.dueDate.getUTCFullYear(),
                input.dueDate.getUTCMonth(),
                input.dueDate.getUTCDate(),
                0,
                0,
                0,
                0,
              ),
            )
          : addMonthsClamped(input.dueDate, i, resolvedDueDay);
    } else {
      installmentDueDate = addMonthsClamped(
        input.startDate,
        installmentNo,
        resolvedDueDay,
      );
    }

    installments.push({
      installmentNo,
      dueDate: installmentDueDate,
      principalAmount: principalPart,
      interestAmount: interestPart,
      totalAmount: totalPart,
    });
  }

  return {
    type: input.type,
    paymentScheme: input.paymentScheme,
    principalAmount: input.principalAmount,
    totalPayable,
    remainingPrincipal: input.principalAmount,
    tenorMonth,
    installmentAmount,
    interestRate: normalizedInterestRate,
    dueDay: resolvedDueDay,
    startDate: input.startDate,
    installments,
    creditCardLimitDeduction: isCreditCardScheme
      ? input.principalAmount
      : null,
  };
}

export interface ValidateLoanUpdateInput {
  existing: LoanWithInstallmentsEntity;
  dueDay?: number | null;
  interestRate?: string | number | null;
  status?: LoanStatus;
}

export interface ValidatedLoanUpdateValues {
  interestRate?: string | null;
}

export function validateLoanUpdateRules(
  input: ValidateLoanUpdateInput,
): ValidatedLoanUpdateValues {
  if (
    input.dueDay !== undefined &&
    input.dueDay !== null &&
    (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31)
  ) {
    throw new ValidationError(
      "dueDay must be an integer between 1 and 31",
      [{ field: "dueDay", message: "Must be between 1 and 31" }],
      "INVALID_DUE_DAY",
    );
  }

  const hasUnpaidInstallments = input.existing.installments.some(
    (item) => item.status === "UNPAID",
  );

  if (input.status === "PAID_OFF" && hasUnpaidInstallments) {
    throw new ValidationError(
      "Cannot mark loan as PAID_OFF while unpaid installments remain",
      [
        {
          field: "status",
          message: "All installments must be PAID before marking loan PAID_OFF",
        },
      ],
      "UNPAID_INSTALLMENTS_REMAIN",
    );
  }

  if (input.status === "ACTIVE" && !hasUnpaidInstallments) {
    throw new ValidationError(
      "Cannot mark loan as ACTIVE when all installments are already PAID",
      [
        {
          field: "status",
          message: "Loan has no remaining unpaid installments",
        },
      ],
      "NO_UNPAID_INSTALLMENTS",
    );
  }

  return {
    interestRate:
      input.interestRate !== undefined
        ? normalizeInterestRate(input.interestRate)
        : undefined,
  };
}

export interface ComputeDebtPaymentEffectsInput {
  loan: Pick<
    LoanEntity,
    "id" | "type" | "accountId" | "remainingPrincipal" | "status"
  >;
  installment: Pick<
    LoanInstallmentEntity,
    "id" | "loanId" | "principalAmount" | "totalAmount" | "status"
  >;
  unpaidInstallmentsCount: number;
  accountSourceId: string;
  paymentAmount: Money | null;
  creditCardLimits: {
    creditLimit: Money | null;
    availableLimit: Money | null;
  } | null;
}

export interface DebtPaymentEffects {
  resolvedAmount: Money;
  nextRemainingPrincipal: Money;
  nextLoanStatus: LoanStatus;
  nextCreditCardAvailableLimit: Money | null;
  restoredCreditCardLimit: Money | null;
}

/**
 * Pure domain calculation for paying a single LoanInstallment via DEBT_PAYMENT.
 * - Rejects paying an already-PAID installment (ConflictError).
 * - Rejects paying a credit card loan from the exact same credit card account.
 * - Reduces remainingPrincipal by installment.principalAmount (clamped >= 0).
 * - Marks loan PAID_OFF when this is the final unpaid installment.
 * - Restores Credit Card availableLimit by installment.principalAmount (capped at creditLimit).
 */
export function computeDebtPaymentEffects(
  input: ComputeDebtPaymentEffectsInput,
): DebtPaymentEffects {
  if (input.installment.loanId !== input.loan.id) {
    throw new ValidationError(
      "Installment does not belong to the specified loan",
      [
        {
          field: "loanInstallmentId",
          message: "Installment does not belong to this loan",
        },
      ],
      "INSTALLMENT_LOAN_MISMATCH",
    );
  }

  if (input.installment.status === "PAID") {
    throw new ConflictError(
      "This loan installment has already been paid",
      "INSTALLMENT_ALREADY_PAID",
    );
  }

  if (
    input.loan.accountId !== null &&
    input.accountSourceId === input.loan.accountId
  ) {
    throw new ValidationError(
      "Cannot pay a credit card loan using the same credit card account",
      [
        {
          field: "accountSourceId",
          message: "Source account must differ from the linked credit card",
        },
      ],
      "SAME_ACCOUNT_DEBT_PAYMENT",
    );
  }

  const resolvedAmount = input.paymentAmount ?? input.installment.totalAmount;
  if (!resolvedAmount.isPositive()) {
    throw new ValidationError(
      "Debt payment amount must be greater than 0",
      [{ field: "amount", message: "Must be greater than 0" }],
      "INVALID_PAYMENT_AMOUNT",
    );
  }

  const rawRemaining = input.loan.remainingPrincipal.subtract(
    input.installment.principalAmount,
  );
  const nextRemainingPrincipal = rawRemaining.isNegative()
    ? Money.zero()
    : rawRemaining;

  const isFinalInstallment = input.unpaidInstallmentsCount <= 1;
  const nextLoanStatus: LoanStatus = isFinalInstallment ? "PAID_OFF" : "ACTIVE";

  let nextCreditCardAvailableLimit: Money | null = null;
  let restoredCreditCardLimit: Money | null = null;

  if (
    input.loan.type === "CREDIT_CARD" &&
    input.loan.accountId !== null &&
    input.creditCardLimits !== null &&
    input.creditCardLimits.availableLimit !== null
  ) {
    const currentAvailable = input.creditCardLimits.availableLimit;
    const rawNextAvailable = currentAvailable.add(
      input.installment.principalAmount,
    );
    const cappedNextAvailable =
      input.creditCardLimits.creditLimit !== null &&
      rawNextAvailable.greaterThan(input.creditCardLimits.creditLimit)
        ? input.creditCardLimits.creditLimit
        : rawNextAvailable;

    nextCreditCardAvailableLimit = cappedNextAvailable;
    const delta = cappedNextAvailable.subtract(currentAvailable);
    restoredCreditCardLimit = delta.isNegative() ? Money.zero() : delta;
  }

  return {
    resolvedAmount,
    nextRemainingPrincipal,
    nextLoanStatus,
    nextCreditCardAvailableLimit,
    restoredCreditCardLimit,
  };
}

export interface ComputeDebtPaymentRollbackInput {
  loan: Pick<
    LoanEntity,
    "id" | "type" | "accountId" | "principalAmount" | "remainingPrincipal"
  >;
  installment: Pick<LoanInstallmentEntity, "id" | "principalAmount">;
  creditCardAvailableLimit: Money | null;
}

export interface DebtPaymentRollbackEffects {
  nextRemainingPrincipal: Money;
  nextLoanStatus: LoanStatus;
  nextCreditCardAvailableLimit: Money | null;
}

/**
 * Pure domain calculation for rolling back a deleted DEBT_PAYMENT transaction.
 * - Restores remainingPrincipal by +installment.principalAmount (capped at loan.principalAmount).
 * - Reverts loan status back to ACTIVE.
 * - Re-deducts Credit Card availableLimit by installment.principalAmount (floored at 0.00).
 */
export function computeDebtPaymentRollbackEffects(
  input: ComputeDebtPaymentRollbackInput,
): DebtPaymentRollbackEffects {
  const rawRemaining = input.loan.remainingPrincipal.add(
    input.installment.principalAmount,
  );
  const nextRemainingPrincipal = rawRemaining.greaterThan(
    input.loan.principalAmount,
  )
    ? input.loan.principalAmount
    : rawRemaining;

  let nextCreditCardAvailableLimit: Money | null = null;
  if (
    input.loan.type === "CREDIT_CARD" &&
    input.loan.accountId !== null &&
    input.creditCardAvailableLimit !== null
  ) {
    const rawLimit = input.creditCardAvailableLimit.subtract(
      input.installment.principalAmount,
    );
    nextCreditCardAvailableLimit = rawLimit.isNegative()
      ? Money.zero()
      : rawLimit;
  }

  return {
    nextRemainingPrincipal,
    nextLoanStatus: "ACTIVE",
    nextCreditCardAvailableLimit,
  };
}
