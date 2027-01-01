import type { Money } from "@/shared/domain/money";

export const FUNDING_TYPES = [
  "CASH",
  "REKSADANA",
  "GOLD",
  "STOCK",
  "MIXED",
] as const;

export type FundingType = (typeof FUNDING_TYPES)[number];

export const TARGET_STATUSES = [
  "IN_PROGRESS",
  "ACHIEVED",
  "ARCHIVED",
] as const;

export type TargetStatus = (typeof TARGET_STATUSES)[number];

export interface FinancialTargetEntity {
  id: string;
  householdId: string;
  name: string;
  targetAmount: Money;
  currentAmount: Money;
  monthlyAllocation: Money | null;
  fundingType: FundingType;
  targetDate: Date | null;
  status: TargetStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface FinancialTargetProgressMetrics {
  remainingAmount: Money;
  completionPercent: number;
  estimatedMonthsToTarget: number | null;
}

export interface FinancialTargetDelta {
  financialTargetId: string;
  delta: Money;
}
