import {
  Prisma,
  type Account,
  type Category,
  type Transaction,
} from "@prisma/client";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  CategoryEntity,
  CategoryType,
} from "@/modules/budgeting/domain/category.entity";
import { ensureMonthlyBudgetAutoCarryoverTx } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import type {
  CreateTransactionLineInput,
  LedgerRepository,
  LedgerUnitOfWork,
  ListTransactionsFilter,
  ListTransactionsResult,
  QuickAddCategoryData,
  UpdateTransactionData,
} from "@/modules/ledger/domain/ledger.repository";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { NotFoundError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function mapAccount(row: Account): AccountEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    ownerMemberId: row.ownerMemberId,
    name: row.name,
    type: row.type,
    isShared: row.isShared,
    isEmergencyFund: row.isEmergencyFund,
    balance: Money.fromDecimalLike(row.balance),
    creditLimit:
      row.creditLimit !== null ? Money.fromDecimalLike(row.creditLimit) : null,
    availableLimit:
      row.availableLimit !== null
        ? Money.fromDecimalLike(row.availableLimit)
        : null,
    isActive: row.isActive,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCategory(row: Category): CategoryEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    type: row.type,
    incomeClass: row.incomeClass,
    parentId: row.parentId,
    name: row.name,
    description: row.description,
    isSinkingFund: row.isSinkingFund,
    isActive: row.isActive,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTransaction(row: Transaction): TransactionEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    memberId: row.memberId,
    date: row.date,
    periodYm: row.periodYm,
    type: row.type,
    amount: Money.fromDecimalLike(row.amount),
    categoryId: row.categoryId,
    accountSourceId: row.accountSourceId,
    accountDestId: row.accountDestId,
    financialTargetId: row.financialTargetId,
    eventBudgetId: row.eventBudgetId,
    eventBudgetItemId: row.eventBudgetItemId,
    loanInstallmentId: row.loanInstallmentId,
    isReimbursable: row.isReimbursable,
    isSplit: row.isSplit,
    note: row.note,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

class PrismaLedgerUnitOfWork implements LedgerUnitOfWork {
  constructor(private readonly tx: PrismaTransactionClient) {}

  public async findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null> {
    const row = await this.tx.account.findFirst({
      where: {
        id: accountId,
        householdId,
      },
    });
    return row ? mapAccount(row) : null;
  }

  public async applyAccountBalanceDeltas(
    householdId: string,
    deltas: readonly AccountBalanceDelta[],
  ): Promise<void> {
    for (const item of deltas) {
      if (item.delta.isZero()) {
        continue;
      }

      const result = await this.tx.account.updateMany({
        where: {
          id: item.accountId,
          householdId,
        },
        data: {
          balance: {
            increment: new Prisma.Decimal(item.delta.toDecimalString()),
          },
        },
      });

      if (result.count !== 1) {
        throw new NotFoundError(
          "Account not found during balance update",
          "ACCOUNT_NOT_FOUND",
        );
      }
    }
  }

  public async findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null> {
    const row = await this.tx.category.findFirst({
      where: {
        id: categoryId,
        householdId,
      },
    });
    return row ? mapCategory(row) : null;
  }

  public async findDuplicateCategory(
    householdId: string,
    type: CategoryType,
    name: string,
    parentId: string | null,
  ): Promise<CategoryEntity | null> {
    const row = await this.tx.category.findFirst({
      where: {
        householdId,
        type,
        parentId,
        name: {
          equals: name,
          mode: "insensitive",
        },
      },
    });
    return row ? mapCategory(row) : null;
  }

  public async createCategory(
    householdId: string,
    input: QuickAddCategoryData,
  ): Promise<CategoryEntity> {
    const row = await this.tx.category.create({
      data: {
        householdId,
        type: input.type,
        incomeClass: input.incomeClass,
        parentId: input.parentId,
        name: input.name,
        description: input.description,
        isSinkingFund: input.isSinkingFund,
        isActive: true,
        archivedAt: null,
      },
    });
    return mapCategory(row);
  }

  public async memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean> {
    const member = await this.tx.householdMember.findFirst({
      where: {
        id: memberId,
        householdId,
      },
      select: { id: true },
    });
    return member !== null;
  }

  public async findTransactionById(
    householdId: string,
    transactionId: string,
  ): Promise<TransactionEntity | null> {
    const row = await this.tx.transaction.findFirst({
      where: {
        id: transactionId,
        householdId,
      },
    });
    return row ? mapTransaction(row) : null;
  }

  public async createTransaction(
    householdId: string,
    input: CreateTransactionLineInput,
  ): Promise<TransactionEntity> {
    const row = await this.tx.transaction.create({
      data: {
        householdId,
        memberId: input.memberId,
        date: input.date,
        periodYm: input.periodYm,
        type: input.type,
        amount: input.amount.toDecimalString(),
        categoryId: input.categoryId,
        accountSourceId: input.accountSourceId,
        accountDestId: input.accountDestId,
        isReimbursable: input.isReimbursable,
        isSplit: input.isSplit,
        note: input.note,
        createdBy: input.createdBy,
        updatedBy: null,
      },
    });
    return mapTransaction(row);
  }

  public async updateTransaction(
    householdId: string,
    transactionId: string,
    input: UpdateTransactionData,
  ): Promise<TransactionEntity | null> {
    const result = await this.tx.transaction.updateMany({
      where: {
        id: transactionId,
        householdId,
      },
      data: {
        date: input.date,
        periodYm: input.periodYm,
        amount: input.amount.toDecimalString(),
        categoryId: input.categoryId,
        accountSourceId: input.accountSourceId,
        accountDestId: input.accountDestId,
        isReimbursable: input.isReimbursable,
        isSplit: input.isSplit,
        note: input.note,
        updatedBy: input.updatedBy,
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findTransactionById(householdId, transactionId);
  }

  public async deleteTransaction(
    householdId: string,
    transactionId: string,
  ): Promise<boolean> {
    const result = await this.tx.transaction.deleteMany({
      where: {
        id: transactionId,
        householdId,
      },
    });
    return result.count > 0;
  }

  public async ensureMonthlyBudgetForPeriod(
    householdId: string,
    periodYm: string,
  ): Promise<void> {
    await ensureMonthlyBudgetAutoCarryoverTx(this.tx, householdId, periodYm);
  }
}

export class PrismaLedgerRepository implements LedgerRepository {
  public async list(
    householdId: string,
    filter: ListTransactionsFilter,
  ): Promise<ListTransactionsResult> {
    if (
      filter.allowedCategoryIds !== undefined &&
      filter.allowedCategoryIds.length === 0
    ) {
      return { items: [], total: 0 };
    }

    const where: Prisma.TransactionWhereInput = {
      householdId,
      ...(filter.periodYm ? { periodYm: filter.periodYm } : {}),
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.categoryId
        ? { categoryId: filter.categoryId }
        : filter.allowedCategoryIds !== undefined
          ? { categoryId: { in: [...filter.allowedCategoryIds] } }
          : {}),
      ...(filter.accountId
        ? {
            OR: [
              { accountSourceId: filter.accountId },
              { accountDestId: filter.accountId },
            ],
          }
        : {}),
      ...(filter.memberId
        ? { memberId: filter.memberId }
        : filter.visibleMemberIds !== undefined
          ? { memberId: { in: [...filter.visibleMemberIds] } }
          : {}),
    };

    const skip = (filter.page - 1) * filter.limit;

    const [rows, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip,
        take: filter.limit,
      }),
      prisma.transaction.count({ where }),
    ]);

    return {
      items: rows.map(mapTransaction),
      total,
    };
  }

  public async findById(
    householdId: string,
    transactionId: string,
  ): Promise<TransactionEntity | null> {
    const row = await prisma.transaction.findFirst({
      where: {
        id: transactionId,
        householdId,
      },
    });
    return row ? mapTransaction(row) : null;
  }

  public async runInTransaction<T>(
    work: (uow: LedgerUnitOfWork) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      const uow = new PrismaLedgerUnitOfWork(tx);
      return work(uow);
    });
  }
}

export const ledgerRepository = new PrismaLedgerRepository();
