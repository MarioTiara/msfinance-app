import { Prisma, type FinancialTarget } from "@prisma/client";
import type {
  FinancialTargetDelta,
  FinancialTargetEntity,
} from "@/modules/wealth/domain/financial-target.entity";
import type {
  CreateFinancialTargetRecordInput,
  FinancialTargetRepository,
  ListFinancialTargetsFilter,
  UpdateFinancialTargetRecordInput,
} from "@/modules/wealth/domain/financial-target.repository";
import {
  computeFinancialTargetDeltaUpdate,
  mergeFinancialTargetDeltas,
} from "@/modules/wealth/domain/financial-target.rules";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function mapFinancialTarget(row: FinancialTarget): FinancialTargetEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    name: row.name,
    targetAmount: Money.fromDecimalLike(row.targetAmount),
    currentAmount: Money.fromDecimalLike(row.currentAmount),
    monthlyAllocation:
      row.monthlyAllocation !== null
        ? Money.fromDecimalLike(row.monthlyAllocation)
        : null,
    fundingType: row.fundingType,
    targetDate: row.targetDate,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Transaction-scoped validation helper usable inside any ACID `prisma.$transaction`.
 * Ensures a referenced FinancialTarget exists in the household and is not ARCHIVED.
 */
export async function requireActiveFinancialTargetTx(
  tx: PrismaTransactionClient,
  householdId: string,
  financialTargetId: string,
): Promise<FinancialTargetEntity> {
  const row = await tx.financialTarget.findFirst({
    where: {
      id: financialTargetId,
      householdId,
    },
  });

  if (!row) {
    throw new ValidationError(
      "financialTargetId does not exist in your household",
      [
        {
          field: "financialTargetId",
          message: "Financial target not found in your household",
        },
      ],
      "FINANCIAL_TARGET_NOT_FOUND",
    );
  }

  if (row.status === "ARCHIVED") {
    throw new ValidationError(
      "Archived financial targets cannot receive new linked mutations",
      [
        {
          field: "financialTargetId",
          message: "Financial target is archived",
        },
      ],
      "FINANCIAL_TARGET_ARCHIVED",
    );
  }

  return mapFinancialTarget(row);
}

/**
 * Transaction-scoped auto-progress helper usable inside any ACID `prisma.$transaction`
 * (Ledger `saving`, Wealth `invest`, and Wealth `physical_asset` create/edit/delete).
 * Merges deltas per target, clamps currentAmount >= 0, and auto-updates status
 * (`IN_PROGRESS` <-> `ACHIEVED`, preserving `ARCHIVED`).
 */
export async function applyFinancialTargetDeltasTx(
  tx: PrismaTransactionClient,
  householdId: string,
  deltas: readonly FinancialTargetDelta[],
): Promise<void> {
  const merged = mergeFinancialTargetDeltas(deltas);

  for (const item of merged) {
    const row = await tx.financialTarget.findFirst({
      where: {
        id: item.financialTargetId,
        householdId,
      },
    });

    if (!row) {
      // Target may have been deleted earlier (FK onDelete: SetNull); skip cleanly on rollback
      continue;
    }

    const entity = mapFinancialTarget(row);
    const { nextCurrentAmount, nextStatus } = computeFinancialTargetDeltaUpdate(
      entity,
      item.delta,
    );

    await tx.financialTarget.updateMany({
      where: {
        id: item.financialTargetId,
        householdId,
      },
      data: {
        currentAmount: new Prisma.Decimal(nextCurrentAmount.toDecimalString()),
        status: nextStatus,
      },
    });
  }
}

export class PrismaFinancialTargetRepository
  implements FinancialTargetRepository
{
  public async list(
    householdId: string,
    filter?: ListFinancialTargetsFilter,
  ): Promise<FinancialTargetEntity[]> {
    const rows = await prisma.financialTarget.findMany({
      where: {
        householdId,
        ...(filter?.status
          ? { status: filter.status }
          : filter?.includeArchived
            ? {}
            : { status: { not: "ARCHIVED" } }),
        ...(filter?.fundingType ? { fundingType: filter.fundingType } : {}),
      },
      orderBy: [{ status: "asc" }, { targetDate: "asc" }, { createdAt: "desc" }],
    });

    return rows.map(mapFinancialTarget);
  }

  public async findById(
    householdId: string,
    targetId: string,
  ): Promise<FinancialTargetEntity | null> {
    const row = await prisma.financialTarget.findFirst({
      where: {
        id: targetId,
        householdId,
      },
    });
    return row ? mapFinancialTarget(row) : null;
  }

  public async create(
    householdId: string,
    input: CreateFinancialTargetRecordInput,
  ): Promise<FinancialTargetEntity> {
    const row = await prisma.financialTarget.create({
      data: {
        householdId,
        name: input.name,
        targetAmount: new Prisma.Decimal(input.targetAmount.toDecimalString()),
        currentAmount: new Prisma.Decimal(
          input.currentAmount.toDecimalString(),
        ),
        monthlyAllocation:
          input.monthlyAllocation !== null
            ? new Prisma.Decimal(input.monthlyAllocation.toDecimalString())
            : null,
        fundingType: input.fundingType,
        targetDate: input.targetDate,
        status: input.status,
      },
    });

    return mapFinancialTarget(row);
  }

  public async update(
    householdId: string,
    targetId: string,
    input: UpdateFinancialTargetRecordInput,
  ): Promise<FinancialTargetEntity | null> {
    const result = await prisma.financialTarget.updateMany({
      where: {
        id: targetId,
        householdId,
      },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.targetAmount !== undefined
          ? {
              targetAmount: new Prisma.Decimal(
                input.targetAmount.toDecimalString(),
              ),
            }
          : {}),
        ...(input.currentAmount !== undefined
          ? {
              currentAmount: new Prisma.Decimal(
                input.currentAmount.toDecimalString(),
              ),
            }
          : {}),
        ...(input.monthlyAllocation !== undefined
          ? {
              monthlyAllocation:
                input.monthlyAllocation !== null
                  ? new Prisma.Decimal(
                      input.monthlyAllocation.toDecimalString(),
                    )
                  : null,
            }
          : {}),
        ...(input.fundingType !== undefined
          ? { fundingType: input.fundingType }
          : {}),
        ...(input.targetDate !== undefined
          ? { targetDate: input.targetDate }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findById(householdId, targetId);
  }

  public async delete(
    householdId: string,
    targetId: string,
  ): Promise<boolean> {
    const result = await prisma.financialTarget.deleteMany({
      where: {
        id: targetId,
        householdId,
      },
    });
    return result.count > 0;
  }
}

export const financialTargetRepository = new PrismaFinancialTargetRepository();
