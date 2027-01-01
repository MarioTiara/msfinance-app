import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { Money } from "@/shared/domain/money";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "./investment.entity";
import type {
  NetWorthLoanSnapshot,
  PhysicalAssetEntity,
  PhysicalAssetType,
} from "./physical-asset.entity";

export interface ListPhysicalAssetsFilter {
  assetType?: PhysicalAssetType;
  financialTargetId?: string;
}

export interface CreatePhysicalAssetRecordInput {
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
}

export interface UpdatePhysicalAssetRecordInput {
  assetType?: PhysicalAssetType;
  name?: string;
  detail?: string | null;
  acquisitionValue?: Money;
  currentValue?: Money;
  annualDepreciationRate?: string | null;
  annualAppreciationRate?: string | null;
  annualTaxAmount?: Money | null;
  financialTargetId?: string | null;
  acquiredAt?: Date | null;
}

export interface NetWorthDataset {
  accounts: AccountEntity[];
  investments: InvestmentWithTransactionEntity[];
  marketValues: AssetMarketValueEntity[];
  physicalAssets: PhysicalAssetEntity[];
  loans: NetWorthLoanSnapshot[];
}

export interface PhysicalAssetRepository {
  list(
    householdId: string,
    filter?: ListPhysicalAssetsFilter,
  ): Promise<PhysicalAssetEntity[]>;
  findById(
    householdId: string,
    assetId: string,
  ): Promise<PhysicalAssetEntity | null>;
  financialTargetExistsInHousehold(
    householdId: string,
    financialTargetId: string,
  ): Promise<boolean>;
  create(
    householdId: string,
    input: CreatePhysicalAssetRecordInput,
  ): Promise<PhysicalAssetEntity>;
  update(
    householdId: string,
    assetId: string,
    input: UpdatePhysicalAssetRecordInput,
  ): Promise<PhysicalAssetEntity | null>;
  delete(householdId: string, assetId: string): Promise<boolean>;
  loadNetWorthDataset(
    householdId: string,
    options?: {
      visibleMemberIds?: readonly string[];
    },
  ): Promise<NetWorthDataset>;
}
