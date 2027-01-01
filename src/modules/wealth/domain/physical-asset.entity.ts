import type { AccountEntity, AccountType } from "@/modules/budgeting/domain/account.entity";
import type { LoanType } from "@/modules/debt/domain/loan.entity";
import type { Money } from "@/shared/domain/money";
import type {
  InvestmentInstrumentType,
  InvestmentPortfolioSummaryEntity,
} from "./investment.entity";

export const PHYSICAL_ASSET_TYPES = [
  "VEHICLE",
  "PROPERTY",
  "LAND",
  "ELECTRONICS",
  "PHYSICAL_GOLD",
  "OTHER",
] as const;

export type PhysicalAssetType = (typeof PHYSICAL_ASSET_TYPES)[number];

export const LIQUID_ACCOUNT_TYPES = [
  "BANK",
  "EWALLET",
  "CASH",
  "POCKET",
] as const;

export type LiquidAccountType = (typeof LIQUID_ACCOUNT_TYPES)[number];

export interface PhysicalAssetEntity {
  id: string;
  householdId: string;
  assetType: PhysicalAssetType;
  name: string;
  detail: string | null;
  acquisitionValue: Money;
  currentValue: Money;
  annualDepreciationRate: string | null;
  annualAppreciationRate: string | null;
  annualTaxAmount: Money | null;
  financialTargetId: string | null;
  acquiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PhysicalAssetValuationMetrics {
  unrealizedGainLoss: Money;
  projectedOneYearValue: Money;
  netAnnualHoldingImpact: Money;
}

export interface NetWorthLoanSnapshot {
  id: string;
  type: LoanType;
  remainingPrincipal: Money;
  status: "ACTIVE" | "PAID_OFF";
}

export interface DerivedLiquidAccountSnapshot {
  id: string;
  name: string;
  type: AccountType;
  isEmergencyFund: boolean;
  balance: Money;
}

export interface NetWorthSummaryEntity {
  netWorth: Money;
  totalAssets: Money;
  totalDerivedLiquidAssets: Money;
  totalPhysicalAssets: Money;
  totalRemainingDebt: Money;
  derivedLiquidAssets: {
    totalCashAndBank: Money;
    totalEmergencyFund: Money;
    totalInvestments: Money;
    cashByAccountType: Record<LiquidAccountType, Money>;
    accounts: DerivedLiquidAccountSnapshot[];
    investmentsByInstrumentType: Record<InvestmentInstrumentType, Money>;
    investmentPortfolio: InvestmentPortfolioSummaryEntity;
  };
  physicalAssets: {
    totalAcquisitionValue: Money;
    totalCurrentValue: Money;
    totalUnrealizedGainLoss: Money;
    totalAnnualTaxAmount: Money;
    byAssetType: Record<PhysicalAssetType, Money>;
    count: number;
  };
  debt: {
    totalRemainingPrincipal: Money;
    activeLoansCount: number;
    byLoanType: Record<LoanType, Money>;
  };
}

export function isLiquidAccountType(
  type: AccountEntity["type"],
): type is LiquidAccountType {
  return (LIQUID_ACCOUNT_TYPES as readonly string[]).includes(type);
}
