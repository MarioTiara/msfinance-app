import { z } from "zod";
import type {
  BudgetLineRealization,
  BudgetStatus,
  MemberSpendingBreakdown,
  MonthlyBudgetRealizationSummary,
} from "@/modules/budgeting/domain/monthly-budget.entity";
import { Money } from "@/shared/domain/money";

const NonNegativeMoneySchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx): Money => {
    try {
      const money = Money.fromDecimalLike(value);
      if (money.isNegative()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "plannedAmount must be >= 0",
        });
        return z.NEVER;
      }
      return money;
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid monetary amount",
      });
      return z.NEVER;
    }
  });

export const BudgetItemInputSchema = z.object({
  categoryId: z.string().trim().min(1, "categoryId is required"),
  plannedAmount: NonNegativeMoneySchema,
  note: z.string().trim().max(255).nullable().optional().default(null),
});

export type BudgetItemInputDto = z.infer<typeof BudgetItemInputSchema>;

export const PutMonthlyBudgetSchema = z.object({
  items: z.array(BudgetItemInputSchema),
});

export type PutMonthlyBudgetDto = z.infer<typeof PutMonthlyBudgetSchema>;

/**
 * Accepts either a single item `{ categoryId, plannedAmount, note? }`
 * or a batch `{ items: [...] }` on `/api/v1/budgets/[periodYm]/items`.
 */
export const UpsertBudgetItemsSchema = z.union([
  z.object({
    items: z
      .array(BudgetItemInputSchema)
      .min(1, "At least one budget item is required"),
  }),
  BudgetItemInputSchema.transform((single) => ({ items: [single] })),
]);

export type UpsertBudgetItemsDto = z.infer<typeof UpsertBudgetItemsSchema>;

export const RemoveBudgetItemSchema = z.object({
  categoryId: z.string().trim().min(1, "categoryId is required"),
});

export type RemoveBudgetItemDto = z.infer<typeof RemoveBudgetItemSchema>;

export interface MemberSpendingBreakdownDto {
  memberId: string;
  memberName: string;
  amount: string;
}

export interface BudgetLineRealizationDto {
  itemId: string | null;
  categoryId: string | null;
  categoryName: string;
  parentCategoryId: string | null;
  categoryIsActive: boolean;
  isSinkingFund: boolean;
  plannedAmount: string;
  plannedSharePercent: number;
  actualAmount: string;
  remainingBalance: string;
  status: BudgetStatus;
  note: string | null;
  memberBreakdown: MemberSpendingBreakdownDto[];
}

export interface MonthlyBudgetRealizationDto {
  budgetId: string | null;
  householdId: string;
  periodYm: string;
  sourcePeriodYm: string | null;
  isAutoCarriedOver: boolean;
  autoCarryoverPrompt: string | null;
  items: BudgetLineRealizationDto[];
  unbudgetedExpenses: BudgetLineRealizationDto[];
  totals: {
    totalPlanned: string;
    totalBudgetedActual: string;
    totalUnbudgetedActual: string;
    totalActual: string;
    remainingBalance: string;
    status: BudgetStatus;
    memberBreakdown: MemberSpendingBreakdownDto[];
  };
}

function toMemberBreakdownDto(
  list: readonly MemberSpendingBreakdown[],
): MemberSpendingBreakdownDto[] {
  return list.map((entry) => ({
    memberId: entry.memberId,
    memberName: entry.memberName,
    amount: entry.amount.toDecimalString(),
  }));
}

function toLineDto(line: BudgetLineRealization): BudgetLineRealizationDto {
  return {
    itemId: line.itemId,
    categoryId: line.categoryId,
    categoryName: line.categoryName,
    parentCategoryId: line.parentCategoryId,
    categoryIsActive: line.categoryIsActive,
    isSinkingFund: line.isSinkingFund,
    plannedAmount: line.plannedAmount.toDecimalString(),
    plannedSharePercent: line.plannedSharePercent,
    actualAmount: line.actualAmount.toDecimalString(),
    remainingBalance: line.remainingBalance.toDecimalString(),
    status: line.status,
    note: line.note,
    memberBreakdown: toMemberBreakdownDto(line.memberBreakdown),
  };
}

export function toMonthlyBudgetRealizationDto(
  summary: MonthlyBudgetRealizationSummary,
): MonthlyBudgetRealizationDto {
  return {
    budgetId: summary.budgetId,
    householdId: summary.householdId,
    periodYm: summary.periodYm,
    sourcePeriodYm: summary.sourcePeriodYm,
    isAutoCarriedOver: summary.isAutoCarriedOver,
    autoCarryoverPrompt: summary.autoCarryoverPrompt,
    items: summary.items.map(toLineDto),
    unbudgetedExpenses: summary.unbudgetedExpenses.map(toLineDto),
    totals: {
      totalPlanned: summary.totals.totalPlanned.toDecimalString(),
      totalBudgetedActual: summary.totals.totalBudgetedActual.toDecimalString(),
      totalUnbudgetedActual:
        summary.totals.totalUnbudgetedActual.toDecimalString(),
      totalActual: summary.totals.totalActual.toDecimalString(),
      remainingBalance: summary.totals.remainingBalance.toDecimalString(),
      status: summary.totals.status,
      memberBreakdown: toMemberBreakdownDto(summary.totals.memberBreakdown),
    },
  };
}
