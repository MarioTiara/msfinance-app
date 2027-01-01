import {
  Prisma,
  type EventBudget,
  type EventBudgetItem,
} from "@prisma/client";
import type {
  EventBudgetEntity,
  EventBudgetItemEntity,
  EventExpenseEntry,
} from "@/modules/wealth/domain/event-budget.entity";
import type {
  CreateEventBudgetRecordInput,
  EventBudgetRepository,
  ListEventBudgetsFilter,
  UpdateEventBudgetRecordInput,
} from "@/modules/wealth/domain/event-budget.repository";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function mapItem(row: EventBudgetItem): EventBudgetItemEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    eventBudgetId: row.eventBudgetId,
    itemName: row.itemName,
    plannedAmount: Money.fromDecimalLike(row.plannedAmount),
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapBudget(
  row: EventBudget & { items: EventBudgetItem[] },
): EventBudgetEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    name: row.name,
    fundingSourceNote: row.fundingSourceNote,
    status: row.status,
    startDate: row.startDate,
    endDate: row.endDate,
    items: row.items.map(mapItem),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ResolvedEventBudgetLink {
  eventBudgetId: string | null;
  eventBudgetItemId: string | null;
}

/**
 * Transaction-scoped helper usable inside Ledger's ACID `prisma.$transaction`.
 * Validates that referenced EventBudget (and optional EventBudgetItem) belong to
 * the household, are ACTIVE, and are mutually consistent.
 */
export async function resolveAndValidateEventBudgetLinkTx(
  tx: PrismaTransactionClient,
  householdId: string,
  eventBudgetId: string | null,
  eventBudgetItemId: string | null,
): Promise<ResolvedEventBudgetLink> {
  if (eventBudgetId === null && eventBudgetItemId === null) {
    return { eventBudgetId: null, eventBudgetItemId: null };
  }

  let resolvedBudgetId = eventBudgetId;

  if (eventBudgetItemId !== null) {
    const item = await tx.eventBudgetItem.findFirst({
      where: {
        id: eventBudgetItemId,
        householdId,
      },
      include: {
        eventBudget: true,
      },
    });

    if (!item || item.eventBudget.householdId !== householdId) {
      throw new ValidationError(
        "eventBudgetItemId does not exist in your household",
        [
          {
            field: "eventBudgetItemId",
            message: "Event budget item not found in your household",
          },
        ],
        "EVENT_BUDGET_ITEM_NOT_FOUND",
      );
    }

    if (
      resolvedBudgetId !== null &&
      resolvedBudgetId !== item.eventBudgetId
    ) {
      throw new ValidationError(
        "eventBudgetItemId does not belong to the specified eventBudgetId",
        [
          {
            field: "eventBudgetItemId",
            message: "Item does not belong to the specified event budget",
          },
        ],
        "EVENT_BUDGET_ITEM_MISMATCH",
      );
    }

    if (item.eventBudget.status !== "ACTIVE") {
      throw new ValidationError(
        "Expenses can only be linked to ACTIVE event budgets",
        [
          {
            field: "eventBudgetId",
            message: `Event budget is ${item.eventBudget.status}`,
          },
        ],
        "EVENT_BUDGET_NOT_ACTIVE",
      );
    }

    return {
      eventBudgetId: item.eventBudgetId,
      eventBudgetItemId: item.id,
    };
  }

  // Only eventBudgetId provided (unallocated RAB expense)
  const budget = await tx.eventBudget.findFirst({
    where: {
      id: resolvedBudgetId!,
      householdId,
    },
  });

  if (!budget) {
    throw new ValidationError(
      "eventBudgetId does not exist in your household",
      [
        {
          field: "eventBudgetId",
          message: "Event budget not found in your household",
        },
      ],
      "EVENT_BUDGET_NOT_FOUND",
    );
  }

  if (budget.status !== "ACTIVE") {
    throw new ValidationError(
      "Expenses can only be linked to ACTIVE event budgets",
      [
        {
          field: "eventBudgetId",
          message: `Event budget is ${budget.status}`,
        },
      ],
      "EVENT_BUDGET_NOT_ACTIVE",
    );
  }

  return {
    eventBudgetId: budget.id,
    eventBudgetItemId: null,
  };
}

export class PrismaEventBudgetRepository implements EventBudgetRepository {
  public async list(
    householdId: string,
    filter?: ListEventBudgetsFilter,
  ): Promise<EventBudgetEntity[]> {
    const rows = await prisma.eventBudget.findMany({
      where: {
        householdId,
        ...(filter?.status
          ? { status: filter.status }
          : filter?.includeArchived
            ? {}
            : { status: { not: "ARCHIVED" } }),
      },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });

    return rows.map(mapBudget);
  }

  public async findById(
    householdId: string,
    eventBudgetId: string,
  ): Promise<EventBudgetEntity | null> {
    const row = await prisma.eventBudget.findFirst({
      where: {
        id: eventBudgetId,
        householdId,
      },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
        },
      },
    });
    return row ? mapBudget(row) : null;
  }

  public async listExpensesForEventBudgets(
    householdId: string,
    eventBudgetIds: readonly string[],
    visibleMemberIds?: readonly string[],
  ): Promise<EventExpenseEntry[]> {
    if (eventBudgetIds.length === 0) {
      return [];
    }

    const rows = await prisma.transaction.findMany({
      where: {
        householdId,
        type: "EXPENSE",
        eventBudgetId: { in: [...eventBudgetIds] },
        ...(visibleMemberIds !== undefined
          ? { memberId: { in: [...visibleMemberIds] } }
          : {}),
      },
      include: {
        member: {
          select: { name: true },
        },
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    });

    return rows
      .filter((row) => row.eventBudgetId !== null)
      .map((row) => ({
        transactionId: row.id,
        memberId: row.memberId,
        memberName: row.member.name,
        eventBudgetId: row.eventBudgetId!,
        eventBudgetItemId: row.eventBudgetItemId,
        amount: Money.fromDecimalLike(row.amount),
        date: row.date,
        note: row.note,
      }));
  }

  public async create(
    householdId: string,
    input: CreateEventBudgetRecordInput,
  ): Promise<EventBudgetEntity> {
    const row = await prisma.eventBudget.create({
      data: {
        householdId,
        name: input.name,
        fundingSourceNote: input.fundingSourceNote,
        status: "ACTIVE",
        startDate: input.startDate,
        endDate: input.endDate,
        items: {
          create: input.items.map((item) => ({
            householdId,
            itemName: item.itemName,
            plannedAmount: new Prisma.Decimal(
              item.plannedAmount.toDecimalString(),
            ),
            note: item.note,
          })),
        },
      },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    return mapBudget(row);
  }

  public async update(
    householdId: string,
    eventBudgetId: string,
    input: UpdateEventBudgetRecordInput,
  ): Promise<EventBudgetEntity | null> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.eventBudget.findFirst({
        where: {
          id: eventBudgetId,
          householdId,
        },
        include: {
          items: true,
        },
      });
      if (!existing) {
        return null;
      }

      await tx.eventBudget.updateMany({
        where: {
          id: eventBudgetId,
          householdId,
        },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.fundingSourceNote !== undefined
            ? { fundingSourceNote: input.fundingSourceNote }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.startDate !== undefined
            ? { startDate: input.startDate }
            : {}),
          ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        },
      });

      if (input.items !== undefined) {
        const existingItemIds = new Set(existing.items.map((i) => i.id));
        const keptItemIds = new Set<string>();

        for (const item of input.items) {
          if (item.id !== undefined) {
            if (!existingItemIds.has(item.id)) {
              throw new ValidationError(
                `Event budget item "${item.id}" does not belong to this event budget`,
                [
                  {
                    field: "items",
                    message: `Unknown event budget item id: ${item.id}`,
                  },
                ],
                "EVENT_BUDGET_ITEM_NOT_FOUND",
              );
            }
            keptItemIds.add(item.id);
            await tx.eventBudgetItem.updateMany({
              where: {
                id: item.id,
                householdId,
                eventBudgetId,
              },
              data: {
                itemName: item.itemName,
                plannedAmount: new Prisma.Decimal(
                  item.plannedAmount.toDecimalString(),
                ),
                note: item.note,
              },
            });
          } else {
            const createdItem = await tx.eventBudgetItem.create({
              data: {
                householdId,
                eventBudgetId,
                itemName: item.itemName,
                plannedAmount: new Prisma.Decimal(
                  item.plannedAmount.toDecimalString(),
                ),
                note: item.note,
              },
            });
            keptItemIds.add(createdItem.id);
          }
        }

        const removedIds = existing.items
          .map((i) => i.id)
          .filter((id) => !keptItemIds.has(id));

        if (removedIds.length > 0) {
          await tx.eventBudgetItem.deleteMany({
            where: {
              householdId,
              eventBudgetId,
              id: { in: removedIds },
            },
          });
        }
      }

      const reloaded = await tx.eventBudget.findFirst({
        where: {
          id: eventBudgetId,
          householdId,
        },
        include: {
          items: {
            orderBy: { createdAt: "asc" },
          },
        },
      });

      return reloaded ? mapBudget(reloaded) : null;
    });
  }

  public async delete(
    householdId: string,
    eventBudgetId: string,
  ): Promise<boolean> {
    const result = await prisma.eventBudget.deleteMany({
      where: {
        id: eventBudgetId,
        householdId,
      },
    });
    return result.count > 0;
  }
}

export const eventBudgetRepository = new PrismaEventBudgetRepository();
