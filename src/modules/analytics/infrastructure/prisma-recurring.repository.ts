import {
  Prisma,
  type Account,
  type Category,
  type Transaction,
} from "@prisma/client";
import type {
  CreateRecurringRuleRecordInput,
  ListRecurringRulesFilter,
  RecurringRuleEntity,
  RecurringTransactionType,
  UpdateRecurringRuleRecordInput,
} from "@/modules/analytics/domain/recurring.entity";
import type {
  RecurringExecutionUnitOfWork,
  RecurringRuleRepository,
} from "@/modules/analytics/domain/recurring.repository";
import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import { evaluateAndCreateOverBudgetAlertsTx } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import { isRecurringTransactionType } from "@/modules/analytics/domain/recurring.rules";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import { ensureMonthlyBudgetAutoCarryoverTx } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { AppError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

const RULE_INCLUDE = {
  member: { select: { name: true } },
  category: { select: { name: true } },
  accountSource: { select: { name: true } },
  accountDest: { select: { name: true } },
} satisfies Prisma.RecurringRuleInclude;

type PrismaRecurringRuleWithRelations = Prisma.RecurringRuleGetPayload<{
  include: typeof RULE_INCLUDE;
}>;

function mapRecurringRule(
  row: PrismaRecurringRuleWithRelations,
): RecurringRuleEntity {
  if (!isRecurringTransactionType(row.type)) {
    throw new AppError(
      "INVALID_RECURRING_TYPE",
      `Unsupported recurring transaction type stored in database: ${row.type}`,
      500,
    );
  }

  return {
    id: row.id,
    householdId: row.householdId,
    memberId: row.memberId,
    memberName: row.member.name,
    name: row.name,
    type: row.type as RecurringTransactionType,
    amount: Money.fromDecimalLike(row.amount),
    categoryId: row.categoryId,
    categoryName: row.category?.name ?? null,
    accountSourceId: row.accountSourceId,
    accountSourceName: row.accountSource?.name ?? null,
    accountDestId: row.accountDestId,
    accountDestName: row.accountDest?.name ?? null,
    frequency: row.frequency,
    nextRunDate: row.nextRunDate,
    autoPost: row.autoPost,
    isActive: row.isActive,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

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

function createRecurringUow(
  tx: PrismaTransactionClient,
): RecurringExecutionUnitOfWork {
  return {
    async findAccountById(
      householdId: string,
      accountId: string,
    ): Promise<AccountEntity | null> {
      const row = await tx.account.findFirst({
        where: { id: accountId, householdId },
      });
      return row ? mapAccount(row) : null;
    },

    async findCategoryById(
      householdId: string,
      categoryId: string,
    ): Promise<CategoryEntity | null> {
      const row = await tx.category.findFirst({
        where: { id: categoryId, householdId },
      });
      return row ? mapCategory(row) : null;
    },

    async memberExistsInHousehold(
      householdId: string,
      memberId: string,
    ): Promise<boolean> {
      const row = await tx.householdMember.findFirst({
        where: { id: memberId, householdId, isActive: true },
        select: { id: true },
      });
      return row !== null;
    },

    async claimRuleOccurrence(
      householdId: string,
      ruleId: string,
      expectedNextRunDate: Date,
      newNextRunDate: Date,
    ): Promise<boolean> {
      const result = await tx.recurringRule.updateMany({
        where: {
          id: ruleId,
          householdId,
          isActive: true,
          nextRunDate: expectedNextRunDate,
        },
        data: {
          nextRunDate: newNextRunDate,
        },
      });
      return result.count === 1;
    },

    async createTransaction(householdId, input): Promise<TransactionEntity> {
      const row = await tx.transaction.create({
        data: {
          householdId,
          memberId: input.memberId,
          date: input.date,
          periodYm: input.periodYm,
          type: input.type,
          amount: new Prisma.Decimal(input.amount.toDecimalString()),
          categoryId: input.categoryId,
          accountSourceId: input.accountSourceId,
          accountDestId: input.accountDestId,
          note: input.note,
          createdBy: input.createdBy,
        },
      });
      return mapTransaction(row);
    },

    async applyAccountBalanceDeltas(
      householdId: string,
      deltas: readonly AccountBalanceDelta[],
    ): Promise<void> {
      for (const item of deltas) {
        if (item.delta.isZero()) continue;
        const result = await tx.account.updateMany({
          where: { id: item.accountId, householdId },
          data: {
            balance: {
              increment: new Prisma.Decimal(item.delta.toDecimalString()),
            },
          },
        });
        if (result.count !== 1) {
          throw new AppError(
            "ACCOUNT_UPDATE_FAILED",
            `Failed to update balance for account "${item.accountId}"`,
            500,
          );
        }
      }
    },

    async ensureMonthlyBudgetForPeriod(
      householdId: string,
      periodYm: string,
    ): Promise<void> {
      await ensureMonthlyBudgetAutoCarryoverTx(tx, householdId, periodYm);
    },

    async evaluateBudgetThresholdAlerts(
      householdId: string,
      periodYm: string,
      categoryId: string,
    ): Promise<CreatedBudgetAlertDispatch[]> {
      return evaluateAndCreateOverBudgetAlertsTx(
        tx,
        householdId,
        periodYm,
        categoryId,
      );
    },

    async findExistingReminderNotification(
      householdId: string,
      memberId: string,
      idempotencyKey: string,
    ): Promise<{ id: string } | null> {
      const row = await tx.notification.findFirst({
        where: {
          householdId,
          memberId,
          type: "RECURRING_REMINDER",
          metadata: {
            path: ["idempotencyKey"],
            equals: idempotencyKey,
          },
        },
        select: { id: true },
      });
      return row;
    },

    async createReminderNotification(
      householdId: string,
      input: {
        memberId: string;
        title: string;
        message: string;
        metadata: Record<string, unknown>;
      },
    ): Promise<{ id: string }> {
      const row = await tx.notification.create({
        data: {
          householdId,
          memberId: input.memberId,
          type: "RECURRING_REMINDER",
          title: input.title,
          message: input.message,
          metadata: input.metadata as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return row;
    },

    async markReminderNotificationsRead(
      householdId: string,
      idempotencyKey: string,
    ): Promise<void> {
      await tx.notification.updateMany({
        where: {
          householdId,
          type: "RECURRING_REMINDER",
          isRead: false,
          metadata: {
            path: ["idempotencyKey"],
            equals: idempotencyKey,
          },
        },
        data: {
          isRead: true,
        },
      });
    },

    async findRuleById(
      householdId: string,
      ruleId: string,
    ): Promise<RecurringRuleEntity | null> {
      const row = await tx.recurringRule.findFirst({
        where: { id: ruleId, householdId },
        include: RULE_INCLUDE,
      });
      return row ? mapRecurringRule(row) : null;
    },
  };
}

export class PrismaRecurringRuleRepository implements RecurringRuleRepository {
  public async runInTransaction<T>(
    work: (uow: RecurringExecutionUnitOfWork) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction((tx) => work(createRecurringUow(tx)));
  }

  public async list(
    householdId: string,
    filter?: ListRecurringRulesFilter,
  ): Promise<RecurringRuleEntity[]> {
    if (
      filter?.allowedCategoryIds !== undefined &&
      filter.allowedCategoryIds.length === 0
    ) {
      return [];
    }

    const rows = await prisma.recurringRule.findMany({
      where: {
        householdId,
        ...(filter?.isActive !== undefined
          ? { isActive: filter.isActive }
          : {}),
        ...(filter?.frequency ? { frequency: filter.frequency } : {}),
        ...(filter?.type ? { type: filter.type } : {}),
        ...(filter?.autoPost !== undefined
          ? { autoPost: filter.autoPost }
          : {}),
        ...(filter?.dueBefore
          ? { nextRunDate: { lte: filter.dueBefore } }
          : {}),
        ...(filter?.visibleMemberIds !== undefined
          ? { memberId: { in: [...filter.visibleMemberIds] } }
          : {}),
        ...(filter?.allowedCategoryIds !== undefined
          ? { categoryId: { in: [...filter.allowedCategoryIds] } }
          : {}),
      },
      include: RULE_INCLUDE,
      orderBy: [{ isActive: "desc" }, { nextRunDate: "asc" }, { createdAt: "desc" }],
    });

    return rows.map(mapRecurringRule);
  }

  public async findById(
    householdId: string,
    ruleId: string,
  ): Promise<RecurringRuleEntity | null> {
    const row = await prisma.recurringRule.findFirst({
      where: { id: ruleId, householdId },
      include: RULE_INCLUDE,
    });
    return row ? mapRecurringRule(row) : null;
  }

  public async create(
    householdId: string,
    input: CreateRecurringRuleRecordInput,
  ): Promise<RecurringRuleEntity> {
    const row = await prisma.recurringRule.create({
      data: {
        householdId,
        memberId: input.memberId,
        name: input.name,
        type: input.type,
        amount: new Prisma.Decimal(input.amount.toDecimalString()),
        categoryId: input.categoryId,
        accountSourceId: input.accountSourceId,
        accountDestId: input.accountDestId,
        frequency: input.frequency,
        nextRunDate: input.nextRunDate,
        autoPost: input.autoPost,
        isActive: input.isActive,
        note: input.note,
      },
      include: RULE_INCLUDE,
    });
    return mapRecurringRule(row);
  }

  public async update(
    householdId: string,
    ruleId: string,
    input: UpdateRecurringRuleRecordInput,
  ): Promise<RecurringRuleEntity | null> {
    const result = await prisma.recurringRule.updateMany({
      where: { id: ruleId, householdId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.amount !== undefined
          ? { amount: new Prisma.Decimal(input.amount.toDecimalString()) }
          : {}),
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.accountSourceId !== undefined
          ? { accountSourceId: input.accountSourceId }
          : {}),
        ...(input.accountDestId !== undefined
          ? { accountDestId: input.accountDestId }
          : {}),
        ...(input.frequency !== undefined
          ? { frequency: input.frequency }
          : {}),
        ...(input.nextRunDate !== undefined
          ? { nextRunDate: input.nextRunDate }
          : {}),
        ...(input.autoPost !== undefined ? { autoPost: input.autoPost } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findById(householdId, ruleId);
  }

  public async delete(householdId: string, ruleId: string): Promise<boolean> {
    const result = await prisma.recurringRule.deleteMany({
      where: { id: ruleId, householdId },
    });
    return result.count > 0;
  }

  public async findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null> {
    const row = await prisma.account.findFirst({
      where: { id: accountId, householdId },
    });
    return row ? mapAccount(row) : null;
  }

  public async findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null> {
    const row = await prisma.category.findFirst({
      where: { id: categoryId, householdId },
    });
    return row ? mapCategory(row) : null;
  }

  public async memberExistsInHousehold(
    householdId: string,
    memberId: string,
  ): Promise<boolean> {
    const row = await prisma.householdMember.findFirst({
      where: { id: memberId, householdId, isActive: true },
      select: { id: true },
    });
    return row !== null;
  }

  public async listDueActiveRules(asOf: Date): Promise<RecurringRuleEntity[]> {
    const rows = await prisma.recurringRule.findMany({
      where: {
        isActive: true,
        nextRunDate: { lte: asOf },
      },
      include: RULE_INCLUDE,
      orderBy: [{ nextRunDate: "asc" }, { createdAt: "asc" }],
    });

    return rows.map(mapRecurringRule);
  }
}

export const recurringRuleRepository = new PrismaRecurringRuleRepository();
