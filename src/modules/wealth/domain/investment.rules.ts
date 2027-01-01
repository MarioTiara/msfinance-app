import { ConflictError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import type {
  AssetMarketValueEntity,
  InvestmentAction,
  InvestmentInstrumentType,
  InvestmentPortfolioSummaryEntity,
  InvestmentWithTransactionEntity,
  PortfolioHoldingEntity,
} from "./investment.entity";

const UNIT_SCALE = 4;
const UNIT_SCALE_FACTOR = 10_000n;
const IDX_SHARES_PER_LOT = 100n;
const DECIMAL_REGEX = /^([+-])?(\d+)(?:\.(\d+))?$/;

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
 * Parses a decimal string/number into exact 4-decimal scaled BigInt units
 * matching PostgreSQL DECIMAL(18, 4).
 */
export function parseScaledUnits(
  value: string | number | { toString(): string },
): bigint {
  const raw =
    typeof value === "number"
      ? Number.isFinite(value)
        ? String(value)
        : "NaN"
      : typeof value === "string"
        ? value.trim()
        : value.toString().trim();

  if (/e/i.test(raw)) {
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      throw new ValidationError(`Invalid unit quantity: "${raw}"`);
    }
    return parseScaledUnits(num.toFixed(UNIT_SCALE));
  }

  const match = DECIMAL_REGEX.exec(raw);
  if (!match) {
    throw new ValidationError(`Invalid unit quantity: "${raw}"`, [
      { field: "units", message: "Must be a valid decimal number" },
    ]);
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const intPart = match[2] ?? "0";
  const fracPart = match[3] ?? "";

  if (fracPart.length > UNIT_SCALE) {
    throw new ValidationError(
      `Units "${raw}" exceeds maximum precision of ${UNIT_SCALE} decimal places`,
      [
        {
          field: "units",
          message: `Maximum ${UNIT_SCALE} decimal places allowed`,
        },
      ],
    );
  }

  const paddedFrac = fracPart.padEnd(UNIT_SCALE, "0");
  return sign * (BigInt(intPart) * UNIT_SCALE_FACTOR + BigInt(paddedFrac));
}

export function formatScaledUnits(scaledUnits: bigint): string {
  const negative = scaledUnits < 0n;
  const abs = negative ? -scaledUnits : scaledUnits;
  const whole = abs / UNIT_SCALE_FACTOR;
  const frac = (abs % UNIT_SCALE_FACTOR).toString().padStart(UNIT_SCALE, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function normalizeTickerOrName(
  instrumentType: InvestmentInstrumentType,
  raw: string,
): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ValidationError("tickerOrName cannot be empty", [
      { field: "tickerOrName", message: "Must not be empty" },
    ]);
  }
  return instrumentType === "STOCK" ? trimmed.toUpperCase() : trimmed;
}

export function getInstrumentUnitMultiplier(
  instrumentType: InvestmentInstrumentType,
): bigint {
  return instrumentType === "STOCK" ? IDX_SHARES_PER_LOT : 1n;
}

export interface ComputeInvestmentTradeInput {
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  action: InvestmentAction;
  units: string | number;
  unitPrice: Money;
  fee: Money;
  accountSourceId: string | null;
  accountDestId: string | null;
}

export interface ComputedInvestmentTrade {
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  action: InvestmentAction;
  scaledUnits: bigint;
  formattedUnits: string;
  unitPrice: Money;
  fee: Money;
  grossAmount: Money;
  /**
   * Exact cash impact:
   * - BUY:  grossAmount + fee  (for STOCK: lots * 100 * unitPrice + fee)
   * - SELL: grossAmount - fee  (for STOCK: lots * 100 * unitPrice - fee)
   */
  totalAmount: Money;
}

/**
 * Pure domain math & validation for BUY / SELL investment transactions.
 * Enforces Indonesian Stock lot formula: purchase_amount = lots * 100 * price + fee.
 */
export function computeInvestmentTrade(
  input: ComputeInvestmentTradeInput,
): ComputedInvestmentTrade {
  const normalizedTicker = normalizeTickerOrName(
    input.instrumentType,
    input.tickerOrName,
  );
  const scaledUnits = parseScaledUnits(input.units);

  if (scaledUnits <= 0n) {
    throw new ValidationError(
      "Investment units must be greater than 0",
      [{ field: "units", message: "Must be greater than 0" }],
      "INVALID_INVESTMENT_UNITS",
    );
  }

  if (
    input.instrumentType === "STOCK" &&
    scaledUnits % UNIT_SCALE_FACTOR !== 0n
  ) {
    throw new ValidationError(
      "Indonesian stocks (STOCK) must be traded in whole lots (1 lot = 100 shares)",
      [{ field: "units", message: "Stock lots must be a whole integer" }],
      "INVALID_STOCK_LOTS",
    );
  }

  if (!input.unitPrice.isPositive()) {
    throw new ValidationError(
      "unitPrice must be greater than 0",
      [{ field: "unitPrice", message: "Must be greater than 0" }],
      "INVALID_UNIT_PRICE",
    );
  }

  if (input.fee.isNegative()) {
    throw new ValidationError(
      "Transaction fee cannot be negative",
      [{ field: "fee", message: "Must be >= 0" }],
      "INVALID_INVESTMENT_FEE",
    );
  }

  if (input.action === "BUY") {
    if (!input.accountSourceId) {
      throw new ValidationError(
        "BUY investment transactions require accountSourceId",
        [{ field: "accountSourceId", message: "Required for BUY" }],
      );
    }
    if (input.accountDestId !== null) {
      throw new ValidationError(
        "BUY investment transactions must not specify accountDestId",
        [{ field: "accountDestId", message: "Must be null for BUY" }],
      );
    }
  } else {
    if (!input.accountDestId) {
      throw new ValidationError(
        "SELL investment transactions require accountDestId",
        [{ field: "accountDestId", message: "Required for SELL" }],
      );
    }
    if (input.accountSourceId !== null) {
      throw new ValidationError(
        "SELL investment transactions must not specify accountSourceId",
        [{ field: "accountSourceId", message: "Must be null for SELL" }],
      );
    }
  }

  const multiplier = getInstrumentUnitMultiplier(input.instrumentType);
  const grossMinor = divideHalfAwayFromZero(
    input.unitPrice.toMinorUnits() * scaledUnits * multiplier,
    UNIT_SCALE_FACTOR,
  );
  const grossAmount = Money.fromMinorUnits(grossMinor);

  if (!grossAmount.isPositive()) {
    throw new ValidationError(
      "Computed trade value must be greater than 0",
      [{ field: "units", message: "Trade value rounds to zero" }],
      "INVALID_INVESTMENT_AMOUNT",
    );
  }

  let totalAmount: Money;
  if (input.action === "BUY") {
    totalAmount = grossAmount.add(input.fee);
  } else {
    totalAmount = grossAmount.subtract(input.fee);
    if (!totalAmount.isPositive()) {
      throw new ValidationError(
        "SELL net proceeds (gross - fee) must be greater than 0",
        [
          {
            field: "fee",
            message: "Fee must be less than gross sale amount",
          },
        ],
        "INVALID_INVESTMENT_FEE",
      );
    }
  }

  return {
    instrumentType: input.instrumentType,
    tickerOrName: normalizedTicker,
    action: input.action,
    scaledUnits,
    formattedUnits: formatScaledUnits(scaledUnits),
    unitPrice: input.unitPrice,
    fee: input.fee,
    grossAmount,
    totalAmount,
  };
}

/**
 * Computes net held units (scale 4) from a list of BUY/SELL records for an instrument.
 */
export function computeNetHeldUnits(
  records: readonly Pick<InvestmentWithTransactionEntity, "action" | "units">[],
): bigint {
  let held = 0n;
  for (const record of records) {
    const qty = parseScaledUnits(record.units);
    held += record.action === "BUY" ? qty : -qty;
  }
  return held;
}

export function assertSufficientUnitsForSell(
  currentlyHeldScaledUnits: bigint,
  sellScaledUnits: bigint,
): void {
  if (sellScaledUnits > currentlyHeldScaledUnits) {
    throw new ValidationError(
      `Insufficient investment units to sell (held: ${formatScaledUnits(currentlyHeldScaledUnits)}, requested: ${formatScaledUnits(sellScaledUnits)})`,
      [
        {
          field: "units",
          message: "Cannot sell more units than currently held",
        },
      ],
      "INSUFFICIENT_INVESTMENT_UNITS",
    );
  }
}

export function assertSafeToDeleteInvestment(
  currentlyHeldScaledUnits: bigint,
  investmentToDelete: Pick<
    InvestmentWithTransactionEntity,
    "action" | "units"
  >,
): void {
  if (investmentToDelete.action === "BUY") {
    const buyUnits = parseScaledUnits(investmentToDelete.units);
    if (currentlyHeldScaledUnits - buyUnits < 0n) {
      throw new ConflictError(
        "Cannot delete this BUY investment because some or all of its units have already been sold",
        "INVESTMENT_UNITS_UNDERFLOW",
      );
    }
  }
}

function makeInstrumentKey(
  instrumentType: InvestmentInstrumentType,
  tickerOrName: string,
): string {
  return `${instrumentType}::${tickerOrName.trim().toLowerCase()}`;
}

function computePercent(numeratorMinor: bigint, denominatorMinor: bigint): number {
  if (denominatorMinor <= 0n) {
    return 0;
  }
  // Percentage rounded to 2 decimal places (basis points = * 10000 / denominator -> / 100)
  const scaledPercent = divideHalfAwayFromZero(
    numeratorMinor * 10_000n,
    denominatorMinor,
  );
  return Number(scaledPercent) / 100;
}

/**
 * Pure domain portfolio calculator using exact Weighted Average Cost (WAC)
 * and manual AssetMarketValue prices to compute current value and unrealized gain/loss.
 */
export function computeInvestmentPortfolio(
  investments: readonly InvestmentWithTransactionEntity[],
  marketValues: readonly AssetMarketValueEntity[],
): InvestmentPortfolioSummaryEntity {
  const marketByKey = new Map<string, AssetMarketValueEntity>();
  for (const mv of marketValues) {
    marketByKey.set(makeInstrumentKey(mv.instrumentType, mv.tickerOrName), mv);
  }

  // Sort chronologically so WAC cost-basis reductions on SELL are exact
  const sorted = [...investments].sort((a, b) => {
    const dateDiff = a.transactionDate.getTime() - b.transactionDate.getTime();
    if (dateDiff !== 0) {
      return dateDiff;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  interface PositionAccumulator {
    instrumentType: InvestmentInstrumentType;
    tickerOrName: string;
    heldUnits: bigint;
    costBasisMinor: bigint;
    realizedGainLossMinor: bigint;
    lastUnitPrice: Money;
  }

  const positions = new Map<string, PositionAccumulator>();

  for (const tx of sorted) {
    const key = makeInstrumentKey(tx.instrumentType, tx.tickerOrName);
    const qty = parseScaledUnits(tx.units);

    let acc = positions.get(key);
    if (!acc) {
      acc = {
        instrumentType: tx.instrumentType,
        tickerOrName: tx.tickerOrName,
        heldUnits: 0n,
        costBasisMinor: 0n,
        realizedGainLossMinor: 0n,
        lastUnitPrice: tx.unitPrice,
      };
      positions.set(key, acc);
    }

    acc.lastUnitPrice = tx.unitPrice;

    if (tx.action === "BUY") {
      acc.heldUnits += qty;
      acc.costBasisMinor += tx.totalAmount.toMinorUnits();
    } else {
      const effectiveSellQty = qty > acc.heldUnits ? acc.heldUnits : qty;
      const soldCostBasis =
        acc.heldUnits > 0n
          ? divideHalfAwayFromZero(
              acc.costBasisMinor * effectiveSellQty,
              acc.heldUnits,
            )
          : 0n;
      acc.heldUnits = acc.heldUnits - effectiveSellQty;
      acc.costBasisMinor =
        acc.heldUnits === 0n ? 0n : acc.costBasisMinor - soldCostBasis;
      acc.realizedGainLossMinor += tx.totalAmount.toMinorUnits() - soldCostBasis;
    }
  }

  const holdings: PortfolioHoldingEntity[] = [];
  let totalCostBasisMinor = 0n;
  let totalCurrentValueMinor = 0n;
  let totalRealizedGainLossMinor = 0n;

  for (const [key, acc] of positions.entries()) {
    totalRealizedGainLossMinor += acc.realizedGainLossMinor;

    if (acc.heldUnits <= 0n) {
      continue;
    }

    const multiplier = getInstrumentUnitMultiplier(acc.instrumentType);
    const marketValue = marketByKey.get(key) ?? null;
    const currentPrice = marketValue ? marketValue.currentPrice : acc.lastUnitPrice;

    const currentValueMinor = divideHalfAwayFromZero(
      currentPrice.toMinorUnits() * acc.heldUnits * multiplier,
      UNIT_SCALE_FACTOR,
    );
    const unrealizedGainLossMinor = currentValueMinor - acc.costBasisMinor;

    const averageBuyPriceMinor = divideHalfAwayFromZero(
      acc.costBasisMinor * UNIT_SCALE_FACTOR,
      acc.heldUnits * multiplier,
    );

    totalCostBasisMinor += acc.costBasisMinor;
    totalCurrentValueMinor += currentValueMinor;

    holdings.push({
      instrumentType: acc.instrumentType,
      tickerOrName: acc.tickerOrName,
      heldUnits: formatScaledUnits(acc.heldUnits),
      effectiveUnits: formatScaledUnits(acc.heldUnits * multiplier),
      averageBuyPrice: Money.fromMinorUnits(averageBuyPriceMinor),
      costBasis: Money.fromMinorUnits(acc.costBasisMinor),
      currentPrice,
      hasMarketValue: marketValue !== null,
      marketValueUpdatedAt: marketValue?.updatedAt ?? null,
      currentValue: Money.fromMinorUnits(currentValueMinor),
      unrealizedGainLoss: Money.fromMinorUnits(unrealizedGainLossMinor),
      unrealizedGainLossPercent: computePercent(
        unrealizedGainLossMinor,
        acc.costBasisMinor,
      ),
      realizedGainLoss: Money.fromMinorUnits(acc.realizedGainLossMinor),
    });
  }

  holdings.sort((a, b) => {
    const typeCmp = a.instrumentType.localeCompare(b.instrumentType);
    if (typeCmp !== 0) {
      return typeCmp;
    }
    return a.tickerOrName.localeCompare(b.tickerOrName);
  });

  const totalUnrealizedGainLossMinor =
    totalCurrentValueMinor - totalCostBasisMinor;

  return {
    holdings,
    totals: {
      totalCostBasis: Money.fromMinorUnits(totalCostBasisMinor),
      totalCurrentValue: Money.fromMinorUnits(totalCurrentValueMinor),
      totalUnrealizedGainLoss: Money.fromMinorUnits(
        totalUnrealizedGainLossMinor,
      ),
      totalUnrealizedGainLossPercent: computePercent(
        totalUnrealizedGainLossMinor,
        totalCostBasisMinor,
      ),
      totalRealizedGainLoss: Money.fromMinorUnits(totalRealizedGainLossMinor),
    },
  };
}
