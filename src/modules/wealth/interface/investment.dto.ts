import { z } from "zod";
import type {
  BalanceDeltaDto,
  TransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import {
  INVESTMENT_ACTIONS,
  INVESTMENT_INSTRUMENT_TYPES,
  type AssetMarketValueEntity,
  type InvestmentAction,
  type InvestmentInstrumentType,
  type InvestmentPortfolioSummaryEntity,
  type InvestmentWithTransactionEntity,
  type PortfolioHoldingEntity,
} from "@/modules/wealth/domain/investment.entity";
import { parseScaledUnits } from "@/modules/wealth/domain/investment.rules";
import { Money } from "@/shared/domain/money";

const MoneyValueSchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx): Money => {
    try {
      return Money.fromDecimalLike(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid monetary amount",
      });
      return z.NEVER;
    }
  });

const UnitsValueSchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx): string => {
    try {
      const scaled = parseScaledUnits(value);
      if (scaled <= 0n) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Units must be greater than 0",
        });
        return z.NEVER;
      }
      return typeof value === "string" ? value.trim() : String(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid unit quantity",
      });
      return z.NEVER;
    }
  });

const DateInputSchema = z
  .union([z.string().min(1), z.date()])
  .transform((value, ctx): Date => {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid ISO date value",
      });
      return z.NEVER;
    }
    return parsed;
  });

export const CreateInvestmentSchema = z
  .object({
    instrumentType: z.enum(INVESTMENT_INSTRUMENT_TYPES),
    tickerOrName: z
      .string()
      .trim()
      .min(1, "tickerOrName is required")
      .max(100, "tickerOrName must be at most 100 characters"),
    action: z.enum(INVESTMENT_ACTIONS),
    units: UnitsValueSchema,
    unitPrice: MoneyValueSchema,
    fee: MoneyValueSchema.optional().default("0.00"),
    accountSourceId: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .default(null),
    accountDestId: z.string().trim().min(1).nullable().optional().default(null),
    financialTargetId: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .default(null),
    date: DateInputSchema.optional().default(() => new Date()),
    memberId: z.string().trim().min(1).optional(),
    note: z.string().trim().max(500).nullable().optional().default(null),
  })
  .superRefine((data, ctx) => {
    if (data.action === "BUY") {
      if (!data.accountSourceId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountSourceId"],
          message: "accountSourceId is required for BUY investments",
        });
      }
      if (data.accountDestId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountDestId"],
          message: "accountDestId must be null for BUY investments",
        });
      }
    } else {
      if (!data.accountDestId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountDestId"],
          message: "accountDestId is required for SELL investments",
        });
      }
      if (data.accountSourceId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountSourceId"],
          message: "accountSourceId must be null for SELL investments",
        });
      }
    }
  });

export type CreateInvestmentDto = z.infer<typeof CreateInvestmentSchema>;

export const ListInvestmentsQuerySchema = z.object({
  instrumentType: z.enum(INVESTMENT_INSTRUMENT_TYPES).optional(),
  tickerOrName: z.string().trim().min(1).optional(),
  action: z.enum(INVESTMENT_ACTIONS).optional(),
  financialTargetId: z.string().trim().min(1).optional(),
});

export type ListInvestmentsQueryDto = z.infer<
  typeof ListInvestmentsQuerySchema
>;

export const UpsertAssetMarketValueSchema = z.object({
  instrumentType: z.enum(INVESTMENT_INSTRUMENT_TYPES),
  tickerOrName: z
    .string()
    .trim()
    .min(1, "tickerOrName is required")
    .max(100, "tickerOrName must be at most 100 characters"),
  currentPrice: MoneyValueSchema,
});

export type UpsertAssetMarketValueDto = z.infer<
  typeof UpsertAssetMarketValueSchema
>;

export const UpdateAssetMarketValueSchema = z.object({
  currentPrice: MoneyValueSchema,
});

export type UpdateAssetMarketValueDto = z.infer<
  typeof UpdateAssetMarketValueSchema
>;

export const ListAssetMarketValuesQuerySchema = z.object({
  instrumentType: z.enum(INVESTMENT_INSTRUMENT_TYPES).optional(),
  tickerOrName: z.string().trim().min(1).optional(),
});

export type ListAssetMarketValuesQueryDto = z.infer<
  typeof ListAssetMarketValuesQuerySchema
>;

export interface InvestmentRecordDto {
  id: string;
  householdId: string;
  transactionId: string;
  memberId: string;
  date: string;
  periodYm: string;
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  action: InvestmentAction;
  units: string;
  unitPrice: string;
  fee: string;
  totalAmount: string;
  accountSourceId: string | null;
  accountDestId: string | null;
  financialTargetId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioHoldingDto {
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  heldUnits: string;
  effectiveUnits: string;
  averageBuyPrice: string;
  costBasis: string;
  currentPrice: string;
  hasMarketValue: boolean;
  marketValueUpdatedAt: string | null;
  currentValue: string;
  unrealizedGainLoss: string;
  unrealizedGainLossPercent: number;
  realizedGainLoss: string;
}

export interface InvestmentPortfolioDto {
  holdings: PortfolioHoldingDto[];
  totals: {
    totalCostBasis: string;
    totalCurrentValue: string;
    totalUnrealizedGainLoss: string;
    totalUnrealizedGainLossPercent: number;
    totalRealizedGainLoss: string;
  };
}

export interface ListInvestmentsResponseDto {
  investments: InvestmentRecordDto[];
  portfolio: InvestmentPortfolioDto;
}

export interface CreateInvestmentResponseDto {
  investment: InvestmentRecordDto;
  transaction: TransactionDto;
  balanceDeltas: BalanceDeltaDto[];
}

export interface DeleteInvestmentResponseDto {
  deleted: true;
  id: string;
  transactionId: string;
  reversedDeltas: BalanceDeltaDto[];
}

export interface AssetMarketValueDto {
  id: string;
  householdId: string;
  instrumentType: InvestmentInstrumentType;
  tickerOrName: string;
  currentPrice: string;
  updatedAt: string;
}

export function toInvestmentRecordDto(
  entity: InvestmentWithTransactionEntity,
): InvestmentRecordDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    transactionId: entity.transactionId,
    memberId: entity.memberId,
    date: entity.transactionDate.toISOString(),
    periodYm: entity.periodYm,
    instrumentType: entity.instrumentType,
    tickerOrName: entity.tickerOrName,
    action: entity.action,
    units: entity.units,
    unitPrice: entity.unitPrice.toDecimalString(),
    fee: entity.fee.toDecimalString(),
    totalAmount: entity.totalAmount.toDecimalString(),
    accountSourceId: entity.accountSourceId,
    accountDestId: entity.accountDestId,
    financialTargetId: entity.financialTargetId,
    note: entity.note,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toPortfolioHoldingDto(
  holding: PortfolioHoldingEntity,
): PortfolioHoldingDto {
  return {
    instrumentType: holding.instrumentType,
    tickerOrName: holding.tickerOrName,
    heldUnits: holding.heldUnits,
    effectiveUnits: holding.effectiveUnits,
    averageBuyPrice: holding.averageBuyPrice.toDecimalString(),
    costBasis: holding.costBasis.toDecimalString(),
    currentPrice: holding.currentPrice.toDecimalString(),
    hasMarketValue: holding.hasMarketValue,
    marketValueUpdatedAt: holding.marketValueUpdatedAt?.toISOString() ?? null,
    currentValue: holding.currentValue.toDecimalString(),
    unrealizedGainLoss: holding.unrealizedGainLoss.toDecimalString(),
    unrealizedGainLossPercent: holding.unrealizedGainLossPercent,
    realizedGainLoss: holding.realizedGainLoss.toDecimalString(),
  };
}

export function toInvestmentPortfolioDto(
  summary: InvestmentPortfolioSummaryEntity,
): InvestmentPortfolioDto {
  return {
    holdings: summary.holdings.map(toPortfolioHoldingDto),
    totals: {
      totalCostBasis: summary.totals.totalCostBasis.toDecimalString(),
      totalCurrentValue: summary.totals.totalCurrentValue.toDecimalString(),
      totalUnrealizedGainLoss:
        summary.totals.totalUnrealizedGainLoss.toDecimalString(),
      totalUnrealizedGainLossPercent:
        summary.totals.totalUnrealizedGainLossPercent,
      totalRealizedGainLoss:
        summary.totals.totalRealizedGainLoss.toDecimalString(),
    },
  };
}

export function toAssetMarketValueDto(
  entity: AssetMarketValueEntity,
): AssetMarketValueDto {
  return {
    id: entity.id,
    householdId: entity.householdId,
    instrumentType: entity.instrumentType,
    tickerOrName: entity.tickerOrName,
    currentPrice: entity.currentPrice.toDecimalString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}
