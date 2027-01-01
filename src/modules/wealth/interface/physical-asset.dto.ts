import { z } from "zod";
import type { AccountType } from "@/modules/budgeting/domain/account.entity";
import type { LoanType } from "@/modules/debt/domain/loan.entity";
import type { InvestmentInstrumentType } from "@/modules/wealth/domain/investment.entity";
import {
  PHYSICAL_ASSET_TYPES,
  type LiquidAccountType,
  type NetWorthSummaryEntity,
  type PhysicalAssetEntity,
  type PhysicalAssetType,
} from "@/modules/wealth/domain/physical-asset.entity";
import { computePhysicalAssetValuation } from "@/modules/wealth/domain/physical-asset.rules";
import {
  toInvestmentPortfolioDto,
  type InvestmentPortfolioDto,
} from "@/modules/wealth/interface/investment.dto";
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

const RateInputSchema = z.union([z.string().trim().min(1), z.number()]);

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

export const CreatePhysicalAssetSchema = z.object({
  assetType: z.enum(PHYSICAL_ASSET_TYPES),
  name: z
    .string()
    .trim()
    .min(2, "Asset name must be at least 2 characters")
    .max(120, "Asset name must be at most 120 characters"),
  detail: z.string().trim().max(500).nullable().optional().default(null),
  acquisitionValue: MoneyValueSchema,
  currentValue: MoneyValueSchema.optional(),
  annualDepreciationRate: RateInputSchema.nullable().optional().default(null),
  annualAppreciationRate: RateInputSchema.nullable().optional().default(null),
  annualTaxAmount: MoneyValueSchema.nullable().optional().default(null),
  financialTargetId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .default(null),
  acquiredAt: DateInputSchema.nullable().optional().default(null),
});

export type CreatePhysicalAssetDto = z.infer<typeof CreatePhysicalAssetSchema>;

export const UpdatePhysicalAssetSchema = z
  .object({
    assetType: z.enum(PHYSICAL_ASSET_TYPES).optional(),
    name: z
      .string()
      .trim()
      .min(2, "Asset name must be at least 2 characters")
      .max(120, "Asset name must be at most 120 characters")
      .optional(),
    detail: z.string().trim().max(500).nullable().optional(),
    acquisitionValue: MoneyValueSchema.optional(),
    currentValue: MoneyValueSchema.optional(),
    annualDepreciationRate: RateInputSchema.nullable().optional(),
    annualAppreciationRate: RateInputSchema.nullable().optional(),
    annualTaxAmount: MoneyValueSchema.nullable().optional(),
    financialTargetId: z.string().trim().min(1).nullable().optional(),
    acquiredAt: DateInputSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.assetType !== undefined ||
      data.name !== undefined ||
      data.detail !== undefined ||
      data.acquisitionValue !== undefined ||
      data.currentValue !== undefined ||
      data.annualDepreciationRate !== undefined ||
      data.annualAppreciationRate !== undefined ||
      data.annualTaxAmount !== undefined ||
      data.financialTargetId !== undefined ||
      data.acquiredAt !== undefined,
    "At least one field must be provided for update",
  );

export type UpdatePhysicalAssetDto = z.infer<typeof UpdatePhysicalAssetSchema>;

export const ListPhysicalAssetsQuerySchema = z.object({
  assetType: z.enum(PHYSICAL_ASSET_TYPES).optional(),
  financialTargetId: z.string().trim().min(1).optional(),
});

export type ListPhysicalAssetsQueryDto = z.infer<
  typeof ListPhysicalAssetsQuerySchema
>;

export interface PhysicalAssetDto {
  id: string;
  householdId: string;
  assetType: PhysicalAssetType;
  name: string;
  detail: string | null;
  acquisitionValue: string;
  currentValue: string;
  unrealizedGainLoss: string;
  projectedOneYearValue: string;
  netAnnualHoldingImpact: string;
  annualDepreciationRate: string | null;
  annualAppreciationRate: string | null;
  annualTaxAmount: string | null;
  financialTargetId: string | null;
  acquiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NetWorthSummaryDto {
  netWorth: string;
  totalAssets: string;
  totalDerivedLiquidAssets: string;
  totalPhysicalAssets: string;
  totalRemainingDebt: string;
  derivedLiquidAssets: {
    totalCashAndBank: string;
    totalEmergencyFund: string;
    totalInvestments: string;
    cashByAccountType: Record<LiquidAccountType, string>;
    accounts: {
      id: string;
      name: string;
      type: AccountType;
      isEmergencyFund: boolean;
      balance: string;
    }[];
    investmentsByInstrumentType: Record<InvestmentInstrumentType, string>;
    investmentPortfolio: InvestmentPortfolioDto;
  };
  physicalAssets: {
    totalAcquisitionValue: string;
    totalCurrentValue: string;
    totalUnrealizedGainLoss: string;
    totalAnnualTaxAmount: string;
    byAssetType: Record<PhysicalAssetType, string>;
    count: number;
  };
  debt: {
    totalRemainingPrincipal: string;
    activeLoansCount: number;
    byLoanType: Record<LoanType, string>;
  };
}

export function toPhysicalAssetDto(
  entity: PhysicalAssetEntity,
): PhysicalAssetDto {
  const valuation = computePhysicalAssetValuation(entity);

  return {
    id: entity.id,
    householdId: entity.householdId,
    assetType: entity.assetType,
    name: entity.name,
    detail: entity.detail,
    acquisitionValue: entity.acquisitionValue.toDecimalString(),
    currentValue: entity.currentValue.toDecimalString(),
    unrealizedGainLoss: valuation.unrealizedGainLoss.toDecimalString(),
    projectedOneYearValue: valuation.projectedOneYearValue.toDecimalString(),
    netAnnualHoldingImpact: valuation.netAnnualHoldingImpact.toDecimalString(),
    annualDepreciationRate: entity.annualDepreciationRate,
    annualAppreciationRate: entity.annualAppreciationRate,
    annualTaxAmount: entity.annualTaxAmount?.toDecimalString() ?? null,
    financialTargetId: entity.financialTargetId,
    acquiredAt: entity.acquiredAt?.toISOString() ?? null,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

function mapMoneyRecord<K extends string>(
  record: Record<K, Money>,
): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(record) as K[]) {
    out[key] = record[key].toDecimalString();
  }
  return out;
}

export function toNetWorthSummaryDto(
  summary: NetWorthSummaryEntity,
): NetWorthSummaryDto {
  return {
    netWorth: summary.netWorth.toDecimalString(),
    totalAssets: summary.totalAssets.toDecimalString(),
    totalDerivedLiquidAssets:
      summary.totalDerivedLiquidAssets.toDecimalString(),
    totalPhysicalAssets: summary.totalPhysicalAssets.toDecimalString(),
    totalRemainingDebt: summary.totalRemainingDebt.toDecimalString(),
    derivedLiquidAssets: {
      totalCashAndBank:
        summary.derivedLiquidAssets.totalCashAndBank.toDecimalString(),
      totalEmergencyFund:
        summary.derivedLiquidAssets.totalEmergencyFund.toDecimalString(),
      totalInvestments:
        summary.derivedLiquidAssets.totalInvestments.toDecimalString(),
      cashByAccountType: mapMoneyRecord(
        summary.derivedLiquidAssets.cashByAccountType,
      ),
      accounts: summary.derivedLiquidAssets.accounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        type: acc.type,
        isEmergencyFund: acc.isEmergencyFund,
        balance: acc.balance.toDecimalString(),
      })),
      investmentsByInstrumentType: mapMoneyRecord(
        summary.derivedLiquidAssets.investmentsByInstrumentType,
      ),
      investmentPortfolio: toInvestmentPortfolioDto(
        summary.derivedLiquidAssets.investmentPortfolio,
      ),
    },
    physicalAssets: {
      totalAcquisitionValue:
        summary.physicalAssets.totalAcquisitionValue.toDecimalString(),
      totalCurrentValue:
        summary.physicalAssets.totalCurrentValue.toDecimalString(),
      totalUnrealizedGainLoss:
        summary.physicalAssets.totalUnrealizedGainLoss.toDecimalString(),
      totalAnnualTaxAmount:
        summary.physicalAssets.totalAnnualTaxAmount.toDecimalString(),
      byAssetType: mapMoneyRecord(summary.physicalAssets.byAssetType),
      count: summary.physicalAssets.count,
    },
    debt: {
      totalRemainingPrincipal:
        summary.debt.totalRemainingPrincipal.toDecimalString(),
      activeLoansCount: summary.debt.activeLoansCount,
      byLoanType: mapMoneyRecord(summary.debt.byLoanType),
    },
  };
}
