import { Prisma, type Notification } from "@prisma/client";
import type {
  CreateNotificationInput,
  CreatedBudgetAlertDispatch,
  ListNotificationsFilter,
  ListNotificationsResult,
  NotificationEntity,
  NotificationRecipient,
  NotificationType,
  RecurringBillReminderCandidate,
  UnpaidLoanInstallmentReminderCandidate,
  WeeklyDigestBudgetCategoryItem,
  WeeklyDigestHouseholdDataset,
  WeeklyDigestUpcomingBillItem,
} from "@/modules/analytics/domain/notification.entity";
import type {
  NotificationRepository,
  WeeklyDigestQueryWindow,
} from "@/modules/analytics/domain/notification.repository";
import {
  computeBudgetUtilizationPercent,
  computeDaysUntilDue,
  evaluateBudgetThresholdAlert,
  filterBudgetAlertRecipients,
  toUtcStartOfDay,
} from "@/modules/analytics/domain/notification.rules";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

function parseJsonStringArray(value: Prisma.JsonValue | null | undefined): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function mapMetadata(
  value: Prisma.JsonValue | null,
): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function mapNotification(row: Notification): NotificationEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    memberId: row.memberId,
    type: row.type,
    title: row.title,
    message: row.message,
    metadata: mapMetadata(row.metadata),
    isRead: row.isRead,
    sentAt: row.sentAt,
  };
}

function mapMemberRecipient(member: {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "MEMBER";
  permission: {
    allowedMenus: Prisma.JsonValue;
    isCategoryRestricted: boolean;
    allowedCategoryIds: string[];
  } | null;
}): NotificationRecipient {
  return {
    memberId: member.id,
    name: member.name,
    email: member.email,
    role: member.role,
    allowedMenus: parseJsonStringArray(member.permission?.allowedMenus),
    isCategoryRestricted: member.permission?.isCategoryRestricted ?? false,
    allowedCategoryIds: member.permission?.allowedCategoryIds ?? [],
  };
}

/**
 * Transaction-scoped Over-Budget Alert evaluator invoked inside the SAME ACID
 * `prisma.$transaction` as an `EXPENSE` / `DEBT_PAYMENT` / recurring expense mutation.
 * If the enclosing transaction rolls back, created notifications also roll back.
 * Returns created alerts + recipient email info so callers can send emails post-commit.
 */
export async function evaluateAndCreateOverBudgetAlertsTx(
  tx: PrismaTransactionClient,
  householdId: string,
  periodYm: string,
  categoryId: string,
): Promise<CreatedBudgetAlertDispatch[]> {
  // 1. Find budgeted item for this household, month, and category
  const budgetItem = await tx.monthlyBudgetItem.findFirst({
    where: {
      householdId,
      categoryId,
      budget: {
        householdId,
        periodYm,
      },
    },
    include: {
      category: {
        select: {
          name: true,
        },
      },
      household: {
        select: {
          name: true,
          baseCurrency: true,
        },
      },
    },
  });

  if (!budgetItem) {
    return [];
  }

  const plannedAmount = Money.fromDecimalLike(budgetItem.plannedAmount);
  if (!plannedAmount.isPositive()) {
    return [];
  }

  // 2. Aggregate regular monthly actuals for this category (isolating Event RAB expenses)
  const aggregate = await tx.transaction.aggregate({
    where: {
      householdId,
      periodYm,
      categoryId,
      eventBudgetId: null,
      OR: [
        { type: "EXPENSE" },
        { type: "DEBT_PAYMENT", categoryId: { not: null } },
      ],
    },
    _sum: {
      amount: true,
    },
  });

  const actualAmount = aggregate._sum.amount
    ? Money.fromDecimalLike(aggregate._sum.amount)
    : Money.zero();

  // 3. Evaluate pure domain threshold rules (80% warning, >100% over-budget)
  const decision = evaluateBudgetThresholdAlert({
    householdId,
    householdName: budgetItem.household.name,
    baseCurrency: budgetItem.household.baseCurrency,
    periodYm,
    categoryId,
    categoryName: budgetItem.category.name,
    plannedAmount,
    actualAmount,
  });

  if (!decision) {
    return [];
  }

  // 4. Load active household members & filter by RBAC / category access rules
  const members = await tx.householdMember.findMany({
    where: {
      householdId,
      isActive: true,
    },
    include: {
      permission: {
        select: {
          allowedMenus: true,
          isCategoryRestricted: true,
          allowedCategoryIds: true,
        },
      },
    },
  });

  const recipients = filterBudgetAlertRecipients(
    members.map(mapMemberRecipient),
    categoryId,
  );

  const dispatches: CreatedBudgetAlertDispatch[] = [];

  // 5. Idempotently create one notification per (member, periodYm, categoryId, alertType)
  for (const recipient of recipients) {
    const existing = await tx.notification.findFirst({
      where: {
        householdId,
        memberId: recipient.memberId,
        type: decision.type,
        metadata: {
          path: ["idempotencyKey"],
          equals: decision.idempotencyKey,
        },
      },
      select: { id: true },
    });

    if (existing) {
      continue;
    }

    const created = await tx.notification.create({
      data: {
        householdId,
        memberId: recipient.memberId,
        type: decision.type,
        title: decision.title,
        message: decision.message,
        metadata: {
          ...decision.metadata,
          householdName: budgetItem.household.name,
        } as Prisma.InputJsonValue,
      },
    });

    dispatches.push({
      notification: mapNotification(created),
      recipientEmail: recipient.email,
      recipientName: recipient.name,
    });
  }

  return dispatches;
}

export class PrismaNotificationRepository implements NotificationRepository {
  public async listForMember(
    householdId: string,
    memberId: string,
    filter: ListNotificationsFilter,
  ): Promise<ListNotificationsResult> {
    const where: Prisma.NotificationWhereInput = {
      householdId,
      memberId,
      ...(filter.isRead !== undefined ? { isRead: filter.isRead } : {}),
      ...(filter.type !== undefined ? { type: filter.type } : {}),
    };

    const skip = (filter.page - 1) * filter.limit;

    const [rows, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: [{ sentAt: "desc" }, { id: "desc" }],
        skip,
        take: filter.limit,
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({
        where: {
          householdId,
          memberId,
          isRead: false,
        },
      }),
    ]);

    return {
      items: rows.map(mapNotification),
      total,
      unreadCount,
    };
  }

  public async findByIdForMember(
    householdId: string,
    memberId: string,
    notificationId: string,
  ): Promise<NotificationEntity | null> {
    const row = await prisma.notification.findFirst({
      where: {
        id: notificationId,
        householdId,
        memberId,
      },
    });
    return row ? mapNotification(row) : null;
  }

  public async countUnreadForMember(
    householdId: string,
    memberId: string,
  ): Promise<number> {
    return prisma.notification.count({
      where: {
        householdId,
        memberId,
        isRead: false,
      },
    });
  }

  public async markAsRead(
    householdId: string,
    memberId: string,
    notificationId: string,
    isRead: boolean = true,
  ): Promise<NotificationEntity | null> {
    const result = await prisma.notification.updateMany({
      where: {
        id: notificationId,
        householdId,
        memberId,
      },
      data: {
        isRead,
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findByIdForMember(householdId, memberId, notificationId);
  }

  public async markManyAsRead(
    householdId: string,
    memberId: string,
    notificationIds?: readonly string[],
  ): Promise<number> {
    const result = await prisma.notification.updateMany({
      where: {
        householdId,
        memberId,
        isRead: false,
        ...(notificationIds !== undefined
          ? { id: { in: [...notificationIds] } }
          : {}),
      },
      data: {
        isRead: true,
      },
    });

    return result.count;
  }

  public async findByIdempotencyKey(
    householdId: string,
    memberId: string,
    type: NotificationType,
    idempotencyKey: string,
  ): Promise<NotificationEntity | null> {
    const row = await prisma.notification.findFirst({
      where: {
        householdId,
        memberId,
        type,
        metadata: {
          path: ["idempotencyKey"],
          equals: idempotencyKey,
        },
      },
    });

    return row ? mapNotification(row) : null;
  }

  public async create(
    householdId: string,
    input: CreateNotificationInput,
  ): Promise<NotificationEntity> {
    const row = await prisma.notification.create({
      data: {
        householdId,
        memberId: input.memberId,
        type: input.type,
        title: input.title,
        message: input.message,
        metadata:
          input.metadata !== undefined && input.metadata !== null
            ? (input.metadata as Prisma.InputJsonValue)
            : Prisma.JsonNull,
      },
    });

    return mapNotification(row);
  }

  public async findUnpaidLoanInstallmentsInDateRange(
    startInclusive: Date,
    endInclusive: Date,
  ): Promise<UnpaidLoanInstallmentReminderCandidate[]> {
    const rows = await prisma.loanInstallment.findMany({
      where: {
        status: "UNPAID",
        dueDate: {
          gte: startInclusive,
          lte: endInclusive,
        },
        loan: {
          status: "ACTIVE",
        },
      },
      include: {
        loan: {
          select: {
            id: true,
            name: true,
            tenorMonth: true,
            categoryId: true,
          },
        },
        household: {
          select: {
            id: true,
            name: true,
            baseCurrency: true,
            members: {
              where: { isActive: true },
              include: {
                permission: {
                  select: {
                    allowedMenus: true,
                    isCategoryRestricted: true,
                    allowedCategoryIds: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ dueDate: "asc" }, { installmentNo: "asc" }],
    });

    return rows.map((row) => ({
      installmentId: row.id,
      loanId: row.loanId,
      loanName: row.loan.name,
      installmentNo: row.installmentNo,
      tenorMonth: row.loan.tenorMonth,
      householdId: row.householdId,
      householdName: row.household.name,
      baseCurrency: row.household.baseCurrency,
      dueDate: row.dueDate,
      totalAmount: Money.fromDecimalLike(row.totalAmount),
      categoryId: row.loan.categoryId,
      recipients: row.household.members.map(mapMemberRecipient),
    }));
  }

  public async findActiveRecurringBillsInDateRange(
    startInclusive: Date,
    endInclusive: Date,
  ): Promise<RecurringBillReminderCandidate[]> {
    const rows = await prisma.recurringRule.findMany({
      where: {
        isActive: true,
        type: "EXPENSE",
        nextRunDate: {
          gte: startInclusive,
          lte: endInclusive,
        },
      },
      include: {
        household: {
          select: {
            id: true,
            name: true,
            baseCurrency: true,
            members: {
              where: { isActive: true },
              include: {
                permission: {
                  select: {
                    allowedMenus: true,
                    isCategoryRestricted: true,
                    allowedCategoryIds: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ nextRunDate: "asc" }, { createdAt: "asc" }],
    });

    return rows.map((row) => ({
      ruleId: row.id,
      ruleName: row.name,
      householdId: row.householdId,
      householdName: row.household.name,
      baseCurrency: row.household.baseCurrency,
      memberId: row.memberId,
      nextRunDate: row.nextRunDate,
      amount: Money.fromDecimalLike(row.amount),
      categoryId: row.categoryId,
      autoPost: row.autoPost,
      recipients: row.household.members.map(mapMemberRecipient),
    }));
  }

  public async listHouseholdsForWeeklyDigest(
    window: WeeklyDigestQueryWindow,
  ): Promise<WeeklyDigestHouseholdDataset[]> {
    const households = await prisma.household.findMany({
      include: {
        members: {
          where: { isActive: true },
          include: {
            permission: {
              select: {
                allowedMenus: true,
                isCategoryRestricted: true,
                allowedCategoryIds: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    const upcomingStart = toUtcStartOfDay(window.asOf);
    const datasets: WeeklyDigestHouseholdDataset[] = [];

    for (const household of households) {
      if (household.members.length === 0) {
        continue;
      }

      const [
        weeklyTransactions,
        monthlyBudget,
        periodCategoryActuals,
        upcomingInstallments,
        upcomingRecurringBills,
      ] = await Promise.all([
        prisma.transaction.findMany({
          where: {
            householdId: household.id,
            date: {
              gte: window.weekStart,
              lte: window.weekEnd,
            },
          },
          select: {
            type: true,
            amount: true,
            eventBudgetId: true,
          },
        }),
        prisma.monthlyBudget.findFirst({
          where: {
            householdId: household.id,
            periodYm: window.periodYm,
          },
          include: {
            items: {
              include: {
                category: {
                  select: { name: true },
                },
              },
            },
          },
        }),
        prisma.transaction.groupBy({
          by: ["categoryId"],
          where: {
            householdId: household.id,
            periodYm: window.periodYm,
            eventBudgetId: null,
            categoryId: { not: null },
            OR: [
              { type: "EXPENSE" },
              { type: "DEBT_PAYMENT", categoryId: { not: null } },
            ],
          },
          _sum: {
            amount: true,
          },
        }),
        prisma.loanInstallment.findMany({
          where: {
            householdId: household.id,
            status: "UNPAID",
            dueDate: {
              gte: upcomingStart,
              lte: window.upcomingEnd,
            },
            loan: {
              status: "ACTIVE",
            },
          },
          include: {
            loan: {
              select: { name: true, tenorMonth: true },
            },
          },
          orderBy: { dueDate: "asc" },
        }),
        prisma.recurringRule.findMany({
          where: {
            householdId: household.id,
            isActive: true,
            type: "EXPENSE",
            nextRunDate: {
              gte: upcomingStart,
              lte: window.upcomingEnd,
            },
          },
          orderBy: { nextRunDate: "asc" },
        }),
      ]);

      let weeklySpent = Money.zero();
      let weeklyIncome = Money.zero();

      for (const tx of weeklyTransactions) {
        const amt = Money.fromDecimalLike(tx.amount);
        if (
          (tx.type === "EXPENSE" && tx.eventBudgetId === null) ||
          tx.type === "DEBT_PAYMENT"
        ) {
          weeklySpent = weeklySpent.add(amt);
        } else if (tx.type === "INCOME") {
          weeklyIncome = weeklyIncome.add(amt);
        }
      }

      const actualByCategoryId = new Map<string, Money>();
      for (const row of periodCategoryActuals) {
        if (row.categoryId && row._sum.amount) {
          actualByCategoryId.set(
            row.categoryId,
            Money.fromDecimalLike(row._sum.amount),
          );
        }
      }

      let effectiveBudgetItems = monthlyBudget?.items ?? [];
      if (!monthlyBudget) {
        const previousBudget = await prisma.monthlyBudget.findFirst({
          where: {
            householdId: household.id,
            periodYm: { lt: window.periodYm },
          },
          orderBy: { periodYm: "desc" },
          include: {
            items: {
              where: {
                category: { isActive: true },
              },
              include: {
                category: {
                  select: { name: true },
                },
              },
            },
          },
        });
        effectiveBudgetItems = previousBudget?.items ?? [];
      }

      const budgetCategories: WeeklyDigestBudgetCategoryItem[] = [];
      for (const item of effectiveBudgetItems) {
        const plannedAmount = Money.fromDecimalLike(item.plannedAmount);
        if (!plannedAmount.isPositive()) {
          continue;
        }
        const actualAmount =
          actualByCategoryId.get(item.categoryId) ?? Money.zero();
        const remainingAmount = plannedAmount.subtract(actualAmount);
        const utilizationPercent =
          computeBudgetUtilizationPercent(actualAmount, plannedAmount) ?? 0;

        budgetCategories.push({
          categoryId: item.categoryId,
          categoryName: item.category.name,
          plannedAmount,
          actualAmount,
          remainingAmount,
          utilizationPercent,
        });
      }

      const upcomingBills: WeeklyDigestUpcomingBillItem[] = [
        ...upcomingInstallments.map((inst) => ({
          sourceType: "LOAN_INSTALLMENT" as const,
          sourceId: inst.id,
          name: `${inst.loan.name} (#${inst.installmentNo}/${inst.loan.tenorMonth})`,
          dueDate: inst.dueDate,
          amount: Money.fromDecimalLike(inst.totalAmount),
          daysUntilDue: computeDaysUntilDue(window.asOf, inst.dueDate),
        })),
        ...upcomingRecurringBills.map((rule) => ({
          sourceType: "RECURRING_BILL" as const,
          sourceId: rule.id,
          name: rule.name,
          dueDate: rule.nextRunDate,
          amount: Money.fromDecimalLike(rule.amount),
          daysUntilDue: computeDaysUntilDue(window.asOf, rule.nextRunDate),
        })),
      ].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());

      datasets.push({
        householdId: household.id,
        householdName: household.name,
        baseCurrency: household.baseCurrency,
        weekStart: window.weekStart,
        weekEnd: window.weekEnd,
        weekKey: window.weekKey,
        periodYm: window.periodYm,
        recipients: household.members.map(mapMemberRecipient),
        weeklySpent,
        weeklyIncome,
        weeklyTransactionCount: weeklyTransactions.length,
        budgetCategories,
        upcomingBills,
      });
    }

    return datasets;
  }
}

export const notificationRepository = new PrismaNotificationRepository();
