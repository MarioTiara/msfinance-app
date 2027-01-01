import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import { LOAN_TYPES, type LoanType } from "@/modules/debt/domain/loan.entity";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import {
  INVESTMENT_INSTRUMENT_TYPES,
  type AssetMarketValueEntity,
  type InvestmentInstrumentType,
  type InvestmentWithTransactionEntity,
} from "./investment.entity";
import { computeInvestmentPortfolio } from "./investment.rules";
import {
  isLiquidAccountType,
  LIQUID_ACCOUNT_TYPES,
  PHYSICAL_ASSET_TYPES,
  type DerivedLiquidAccountSnapshot,
  type LiquidAccountType,
  type NetWorthLoanSnapshot,
  type NetWorthSummaryEntity,
  type PhysicalAssetEntity,
  type PhysicalAssetType,
  type PhysicalAssetValuationMetrics,
} from "./physical-asset.entity";

const RATE_REGEX = /^\d{1,3}(?:\.\d{1,2})?$/;

export function normalizeAnnualRate(
  raw: string | number | null | undefined,
  field: "annualDepreciationRate" | "annualAppreciationRate",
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

  if (!RATE_REGEX.test(trimmed)) {
    throw new ValidationError(
      `${field} must be a non-negative decimal with up to 2 decimal places`,
      [{ field, message: "Must be a valid percentage (e.g., 10.50)" }],
      "INVALID_VALUATION_RATE",
    );
  }

  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw new ValidationError(
      `${field} must be between 0.00 and 100.00`,
      [{ field, message: "Must be between 0 and 100" }],
      "INVALID_VALUATION_RATE",
    );
  }

  const [whole, frac = ""] = trimmed.split(".");
  return `${BigInt(whole ?? "0").toString()}.${frac.padEnd(2, "0")}`;
}

export interface ValidatePhysicalAssetInput {
  acquisitionValue: Money;
  currentValue: Money;
  annualDepreciationRate: string | number | null;
  annualAppreciationRate: string | number | null;
  annualTaxAmount: Money | null;
}

export interface ValidatedPhysicalAssetRates {
  annualDepreciationRate: string | null;
  annualAppreciationRate: string | null;
}

export function validatePhysicalAssetRules(
  input: ValidatePhysicalAssetInput,
): ValidatedPhysicalAssetRates {
  if (!input.acquisitionValue.isPositive()) {
    throw new ValidationError(
      "acquisitionValue must be greater than 0",
      [{ field: "acquisitionValue", message: "Must be greater than 0" }],
      "INVALID_ACQUISITION_VALUE",
    );
  }

  if (input.currentValue.isNegative()) {
    throw new ValidationError(
      "currentValue cannot be negative",
      [{ field: "currentValue", message: "Must be >= 0" }],
      "INVALID_CURRENT_VALUE",
    );
  }

  if (input.annualTaxAmount !== null && input.annualTaxAmount.isNegative()) {
    throw new ValidationError(
      "annualTaxAmount cannot be negative",
      [{ field: "annualTaxAmount", message: "Must be >= 0" }],
      "INVALID_TAX_AMOUNT",
    );
  }

  const depreciation = normalizeAnnualRate(
    input.annualDepreciationRate,
    "annualDepreciationRate",
  );
  const appreciation = normalizeAnnualRate(
    input.annualAppreciationRate,
    "annualAppreciationRate",
  );

  const hasPositiveDepreciation =
    depreciation !== null && Money.fromString(depreciation).isPositive();
  const hasPositiveAppreciation =
    appreciation !== null && Money.fromString(appreciation).isPositive();

  if (hasPositiveDepreciation && hasPositiveAppreciation) {
    throw new ValidationError(
      "A physical asset cannot have both positive annualDepreciationRate and positive annualAppreciationRate",
      [
        {
          field: "annualDepreciationRate",
          message:
            "Specify either depreciation or appreciation rate, not both",
        },
      ],
      "CONFLICTING_VALUATION_RATES",
    );
  }

  return {
    annualDepreciationRate: depreciation,
    annualAppreciationRate: appreciation,
  };
}

/**
 * Pure exact-Money valuation helper for a single PhysicalAsset.
 */
export function computePhysicalAssetValuation(
  asset: Pick<
    PhysicalAssetEntity,
    | "acquisitionValue"
    | "currentValue"
    | "annualDepreciationRate"
    | "annualAppreciationRate"
    | "annualTaxAmount"
  >,
): PhysicalAssetValuationMetrics {
  const unrealizedGainLoss = asset.currentValue.subtract(
    asset.acquisitionValue,
  );

  let projectedOneYearValue = asset.currentValue;
  if (
    asset.annualAppreciationRate !== null &&
    Money.fromString(asset.annualAppreciationRate).isPositive()
  ) {
    const delta = asset.currentValue
      .multiply(asset.annualAppreciationRate)
      .divide(100);
    projectedOneYearValue = asset.currentValue.add(delta);
  } else if (
    asset.annualDepreciationRate !== null &&
    Money.fromString(asset.annualDepreciationRate).isPositive()
  ) {
    const delta = asset.currentValue
      .multiply(asset.annualDepreciationRate)
      .divide(100);
    const reduced = asset.currentValue.subtract(delta);
    projectedOneYearValue = reduced.isNegative() ? Money.zero() : reduced;
  }

  const annualValueChange = projectedOneYearValue.subtract(asset.currentValue);
  const annualTax = asset.annualTaxAmount ?? Money.zero();
  const netAnnualHoldingImpact = annualValueChange.subtract(annualTax);

  return {
    unrealizedGainLoss,
    projectedOneYearValue,
    netAnnualHoldingImpact,
  };
}

export interface ComputeNetWorthSummaryInput {
  accounts: readonly AccountEntity[];
  investments: readonly InvestmentWithTransactionEntity[];
  marketValues: readonly AssetMarketValueEntity[];
  physicalAssets: readonly PhysicalAssetEntity[];
  loans: readonly NetWorthLoanSnapshot[];
}

/**
 * Pure domain aggregator for Derived Liquid Assets, Physical Assets, Remaining Debt,
 * and Net Worth Summary:
 *
 * Net Worth = Total Derived Liquid Assets + Total Physical Assets - Total Remaining Debt
 *
 * Derived Liquid Assets are ALWAYS computed live from active liquid accounts
 * (BANK, EWALLET, CASH, POCKET — excluding CREDIT_CARD) plus live
 * investments × asset_market_values. Never duplicated in physical_assets.
 */
export function computeNetWorthSummary(
  input: ComputeNetWorthSummaryInput,
): NetWorthSummaryEntity {
  const cashByAccountType: Record<LiquidAccountType, Money> = {
    BANK: Money.zero(),
    EWALLET: Money.zero(),
    CASH: Money.zero(),
    POCKET: Money.zero(),
  };

  let totalCashAndBank = Money.zero();
  let totalEmergencyFund = Money.zero();
  const liquidAccounts: DerivedLiquidAccountSnapshot[] = [];

  for (const account of input.accounts) {
    if (!account.isActive || !isLiquidAccountType(account.type)) {
      continue;
    }

    totalCashAndBank = totalCashAndBank.add(account.balance);
    cashByAccountType[account.type] = cashByAccountType[account.type].add(
      account.balance,
    );

    if (account.isEmergencyFund) {
      totalEmergencyFund = totalEmergencyFund.add(account.balance);
    }

    liquidAccounts.push({
      id: account.id,
      name: account.name,
      type: account.type,
      isEmergencyFund: account.isEmergencyFund,
      balance: account.balance,
    });
  }

  // Ensure deterministic ordering of liquid account types (reference constant)
  void LIQUID_ACCOUNT_TYPES;

  // Derived Investments via exact WAC portfolio × asset_market_values
  const investmentPortfolio = computeInvestmentPortfolio(
    input.investments,
    input.marketValues,
  );

  const investmentsByInstrumentType = {} as Record<
    InvestmentInstrumentType,
    Money
  >;
  for (const type of INVESTMENT_INSTRUMENT_TYPES) {
    investmentsByInstrumentType[type] = Money.zero();
  }
  for (const holding of investmentPortfolio.holdings) {
    investmentsByInstrumentType[holding.instrumentType] =
      investmentsByInstrumentType[holding.instrumentType].add(
        holding.currentValue,
      );
  }

  const totalInvestments = investmentPortfolio.totals.totalCurrentValue;
  const totalDerivedLiquidAssets = totalCashAndBank.add(totalInvestments);

  // Physical Assets
  const physicalByType = {} as Record<PhysicalAssetType, Money>;
  for (const type of PHYSICAL_ASSET_TYPES) {
    physicalByType[type] = Money.zero();
  }

  let totalPhysicalAcquisition = Money.zero();
  let totalPhysicalCurrent = Money.zero();
  let totalPhysicalTax = Money.zero();

  for (const asset of input.physicalAssets) {
    totalPhysicalAcquisition = totalPhysicalAcquisition.add(
      asset.acquisitionValue,
    );
    totalPhysicalCurrent = totalPhysicalCurrent.add(asset.currentValue);
    if (asset.annualTaxAmount !== null) {
      totalPhysicalTax = totalPhysicalTax.add(asset.annualTaxAmount);
    }
    physicalByType[asset.assetType] = physicalByType[asset.assetType].add(
      asset.currentValue,
    );
  }

  const totalPhysicalUnrealized = totalPhysicalCurrent.subtract(
    totalPhysicalAcquisition,
  );

  // Remaining Debt (ACTIVE loans)
  const debtByLoanType = {} as Record<LoanType, Money>;
  for (const type of LOAN_TYPES) {
    debtByLoanType[type] = Money.zero();
  }

  let totalRemainingDebt = Money.zero();
  let activeLoansCount = 0;

  for (const loan of input.loans) {
    if (loan.status !== "ACTIVE" || !loan.remainingPrincipal.isPositive()) {
      continue;
    }
    activeLoansCount += 1;
    totalRemainingDebt = totalRemainingDebt.add(loan.remainingPrincipal);
    debtByLoanType[loan.type] = debtByLoanType[loan.type].add(
      loan.remainingPrincipal,
    );
  }

  const totalAssets = totalDerivedLiquidAssets.add(totalPhysicalCurrent);
  const netWorth = totalAssets.subtract(totalRemainingDebt);

  return {
    netWorth,
    totalAssets,
    totalDerivedLiquidAssets,
    totalPhysicalAssets: totalPhysicalCurrent,
    totalRemainingDebt,
    derivedLiquidAssets: {
      totalCashAndBank,
      totalEmergencyFund,
      totalInvestments,
      cashByAccountType,
      accounts: liquidAccounts,
      investmentsByInstrumentType,
      investmentPortfolio,
    },
    physicalAssets: {
      totalAcquisitionValue: totalPhysicalAcquisition,
      totalCurrentValue: totalPhysicalCurrent,
      totalUnrealizedGainLoss: totalPhysicalUnrealized,
      totalAnnualTaxAmount: totalPhysicalTax,
      byAssetType: physicalByType,
      count: input.physicalAssets.length,
    },
    debt: {
      totalRemainingPrincipal: totalRemainingDebt,
      activeLoansCount,
      byLoanType: debtByLoanType,
    },
  };
}
