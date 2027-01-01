import type { Money } from "@/shared/domain/money";
import type {
  FinancialTargetEntity,
  FundingType,
  TargetStatus,
} from "./financial-target.entity";

export interface ListFinancialTargetsFilter {
  status?: TargetStatus;
  fundingType?: FundingType;
  includeArchived?: boolean;
}

export interface CreateFinancialTargetRecordInput {
  name: string;
  targetAmount: Money;
  currentAmount: Money;
  monthlyAllocation: Money | null;
  fundingType: FundingType;
  targetDate: Date | null;
  status: TargetStatus;
}

export interface UpdateFinancialTargetRecordInput {
  name?: string;
  targetAmount?: Money;
  currentAmount?: Money;
  monthlyAllocation?: Money | null;
  fundingType?: FundingType;
  targetDate?: Date | null;
  status?: TargetStatus;
}

export interface FinancialTargetRepository {
  list(
    householdId: string,
    filter?: ListFinancialTargetsFilter,
  ): Promise<FinancialTargetEntity[]>;
  findById(
    householdId: string,
    targetId: string,
  ): Promise<FinancialTargetEntity | null>;
  create(
    householdId: string,
    input: CreateFinancialTargetRecordInput,
  ): Promise<FinancialTargetEntity>;
  update(
    householdId: string,
    targetId: string,
    input: UpdateFinancialTargetRecordInput,
  ): Promise<FinancialTargetEntity | null>;
  delete(householdId: string, targetId: string): Promise<boolean>;
}
