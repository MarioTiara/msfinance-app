import type { Money } from "@/shared/domain/money";

export const INVESTMENT_INSTRUMENT_TYPES = [
  "STOCK",
  "REKSADANA",
  "GOLD_DIGITAL",
  "DEPOSITO",
  "BOND",
  "OTHER",
] as const;

export type InvestmentInstrumentType =
  (typeof INVESTMENT_INSTRUMENT_TYPES)[number];

export const INVESTMENT_ACTIONS = ["BUY", "SELL"] as const;
export type InvestmentAction = (typeof INVESTMENT_ACTIONS)[number];

export interface InvestmentEntity {
  id: string;
  householdId: string;
  transactionId: string;
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  action: InvestmentAction;
  /** Exact 4-decimal string (e.g. "10.0000" lots for STOCK, "2.5000" grams for GOLD_DIGITAL). */
  units: string;
  unitPrice: Money;
  fee: Money;
  totalAmount: Money;
  financialTargetId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvestmentWithTransactionEntity extends InvestmentEntity {
  transactionDate: Date;
  periodYm: string;
  memberId: string;
  accountSourceId: string | null;
  accountDestId: string | null;
  note: string | null;
}

export interface AssetMarketValueEntity {
  id: string;
  householdId: string;
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  currentPrice: Money;
  updatedAt: Date;
}

export interface PortfolioHoldingEntity {
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  /** Exact 4-decimal string of currently held lots/units. */
  heldUnits: string;
  /** For STOCK: lots * 100 shares; for others: equals heldUnits. */
  effectiveUnits: string;
  averageBuyPrice: Money;
  costBasis: Money;
  currentPrice: Money;
  hasMarketValue: boolean;
  marketValueUpdatedAt: Date | null;
  currentValue: Money;
  unrealizedGainLoss: Money;
  unrealizedGainLossPercent: number;
  realizedGainLoss: Money;
}

export interface InvestmentPortfolioSummaryEntity {
  holdings: PortfolioHoldingEntity[];
  totals: {
    totalCostBasis: Money;
    totalCurrentValue: Money;
    totalUnrealizedGainLoss: Money;
    totalUnrealizedGainLossPercent: number;
    totalRealizedGainLoss: Money;
  };
}
