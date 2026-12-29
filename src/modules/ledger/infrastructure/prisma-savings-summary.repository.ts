import type { Prisma } from "@prisma/client";
import type {
  PocketRawTransaction,
  SavingsPocketAccount,
  SinkingFundRawData,
} from "@/modules/ledger/domain/savings-summary.entity";
import type {
  SavingsSummaryQueryFilter,
  SavingsSummaryRepository,
} from "@/modules/ledger/domain/savings-summary.repository";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

export class PrismaSavingsSummaryRepository
  implements SavingsSummaryRepository
{
  public async listSavingsPockets(
    householdId: string,
    filter?: SavingsSummaryQueryFilter,
  ): Promise<SavingsPocketAccount[]> {
    const andClauses: Prisma.AccountWhereInput[] = [
      {
        OR: [{ type: "POCKET" }, { isEmergencyFund: true }],
      },
    ];

    if (filter?.visibleMemberIds !== undefined) {
      andClauses.push({
        OR: [
          { isShared: true },
          { ownerMemberId: { in: [...filter.visibleMemberIds] } },
        ],
      });
    }

    const rows = await prisma.account.findMany({
      where: {
        householdId,
        ...(filter?.accountId ? { id: filter.accountId } : {}),
        ...(filter?.includeArchived ? {} : { isActive: true }),
        AND: andClauses,
      },
      orderBy: [{ isEmergencyFund: "desc" }, { createdAt: "asc" }],
    });

    return rows.map((row) => ({
      id: row.id,
      householdId: row.householdId,
      ownerMemberId: row.ownerMemberId,
      name: row.name,
      type: row.type,
      isShared: row.isShared,
      isEmergencyFund: row.isEmergencyFund,
      balance: Money.fromDecimalLike(row.balance),
      isActive: row.isActive,
    }));
  }

  public async listPocketTransactions(
    householdId: string,
    pocketIds: readonly string[],
    visibleMemberIds?: readonly string[],
  ): Promise<PocketRawTransaction[]> {
    if (pocketIds.length === 0) {
      return [];
    }

    const rows = await prisma.transaction.findMany({
      where: {
        householdId,
        OR: [
          { accountSourceId: { in: [...pocketIds] } },
          { accountDestId: { in: [...pocketIds] } },
        ],
        ...(visibleMemberIds !== undefined
          ? { memberId: { in: [...visibleMemberIds] } }
          : {}),
      },
      include: {
        member: { select: { name: true } },
        category: { select: { name: true } },
      },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    });

    return rows.map((row) => ({
      id: row.id,
      date: row.date,
      periodYm: row.periodYm,
      type: row.type,
      amount: Money.fromDecimalLike(row.amount),
      accountSourceId: row.accountSourceId,
      accountDestId: row.accountDestId,
      categoryId: row.categoryId,
      categoryName: row.category?.name ?? null,
      memberId: row.memberId,
      memberName: row.member.name,
      note: row.note,
    }));
  }

  public async listSinkingFundsData(
    householdId: string,
    filter?: {
      includeArchived?: boolean;
      visibleMemberIds?: readonly string[];
      allowedCategoryIds?: readonly string[];
    },
  ): Promise<SinkingFundRawData[]> {
    if (
      filter?.allowedCategoryIds !== undefined &&
      filter.allowedCategoryIds.length === 0
    ) {
      return [];
    }

    const categories = await prisma.category.findMany({
      where: {
        householdId,
        isSinkingFund: true,
        ...(filter?.includeArchived ? {} : { isActive: true }),
        ...(filter?.allowedCategoryIds !== undefined
          ? { id: { in: [...filter.allowedCategoryIds] } }
          : {}),
      },
      include: {
        budgetItems: {
          where: { householdId },
          include: {
            budget: { select: { periodYm: true } },
          },
        },
        transactions: {
          where: {
            householdId,
            type: "EXPENSE",
            ...(filter?.visibleMemberIds !== undefined
              ? { memberId: { in: [...filter.visibleMemberIds] } }
              : {}),
          },
          select: {
            periodYm: true,
            amount: true,
          },
        },
      },
      orderBy: [{ name: "asc" }],
    });

    return categories.map((cat) => ({
      categoryId: cat.id,
      categoryName: cat.name,
      parentId: cat.parentId,
      isActive: cat.isActive,
      allocations: cat.budgetItems.map((item) => ({
        periodYm: item.budget.periodYm,
        plannedAmount: Money.fromDecimalLike(item.plannedAmount),
      })),
      expenses: cat.transactions.map((tx) => ({
        periodYm: tx.periodYm,
        amount: Money.fromDecimalLike(tx.amount),
      })),
    }));
  }
}

export const savingsSummaryRepository = new PrismaSavingsSummaryRepository();
