import {
  Prisma,
  type Account,
  type AssetMarketValue,
  type Investment,
  type PhysicalAsset,
  type Transaction,
} from "@prisma/client";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { FinancialTargetDelta } from "@/modules/wealth/domain/financial-target.entity";
import type {
  AssetMarketValueEntity,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import type {
  NetWorthLoanSnapshot,
  PhysicalAssetEntity,
} from "@/modules/wealth/domain/physical-asset.entity";
import type {
  CreatePhysicalAssetRecordInput,
  ListPhysicalAssetsFilter,
  NetWorthDataset,
  PhysicalAssetRepository,
  UpdatePhysicalAssetRecordInput,
} from "@/modules/wealth/domain/physical-asset.repository";
import {
  applyFinancialTargetDeltasTx,
  requireActiveFinancialTargetTx,
} from "@/modules/wealth/infrastructure/prisma-financial-target.repository";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

function mapPhysicalAsset(row: PhysicalAsset): PhysicalAssetEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    assetType: row.assetType,
    name: row.name,
    detail: row.detail,
    acquisitionValue: Money.fromDecimalLike(row.acquisitionValue),
    currentValue: Money.fromDecimalLike(row.currentValue),
    annualDepreciationRate:
      row.annualDepreciationRate !== null
        ? Money.fromDecimalLike(row.annualDepreciationRate).toDecimalString()
        : null,
    annualAppreciationRate:
      row.annualAppreciationRate !== null
        ? Money.fromDecimalLike(row.annualAppreciationRate).toDecimalString()
        : null,
    annualTaxAmount:
      row.annualTaxAmount !== null
        ? Money.fromDecimalLike(row.annualTaxAmount)
        : null,
    financialTargetId: row.financialTargetId,
    acquiredAt: row.acquiredAt,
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

function mapInvestmentWithTransaction(
  row: Investment & { transaction: Transaction },
): InvestmentWithTransactionEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    transactionId: row.transactionId,
    instrumentType: row.instrumentType,
    tickerOrName: row.tickerOrName,
    action: row.action,
    units: row.units.toFixed(4),
    unitPrice: Money.fromDecimalLike(row.unitPrice),
    fee: Money.fromDecimalLike(row.fee),
    totalAmount: Money.fromDecimalLike(row.totalAmount),
    financialTargetId: row.financialTargetId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    transactionDate: row.transaction.date,
    periodYm: row.transaction.periodYm,
    memberId: row.transaction.memberId,
    accountSourceId: row.transaction.accountSourceId,
    accountDestId: row.transaction.accountDestId,
    note: row.transaction.note,
  };
}

function mapMarketValue(row: AssetMarketValue): AssetMarketValueEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    instrumentType: row.instrumentType,
    tickerOrName: row.tickerOrName,
    currentPrice: Money.fromDecimalLike(row.currentPrice),
    updatedAt: row.updatedAt,
  };
}

export class PrismaPhysicalAssetRepository implements PhysicalAssetRepository {
  public async list(
    householdId: string,
    filter?: ListPhysicalAssetsFilter,
  ): Promise<PhysicalAssetEntity[]> {
    const rows = await prisma.physicalAsset.findMany({
      where: {
        householdId,
        ...(filter?.assetType ? { assetType: filter.assetType } : {}),
        ...(filter?.financialTargetId
          ? { financialTargetId: filter.financialTargetId }
          : {}),
      },
      orderBy: [{ assetType: "asc" }, { createdAt: "desc" }],
    });

    return rows.map(mapPhysicalAsset);
  }

  public async findById(
    householdId: string,
    assetId: string,
  ): Promise<PhysicalAssetEntity | null> {
    const row = await prisma.physicalAsset.findFirst({
      where: {
        id: assetId,
        householdId,
      },
    });
    return row ? mapPhysicalAsset(row) : null;
  }

  public async financialTargetExistsInHousehold(
    householdId: string,
    financialTargetId: string,
  ): Promise<boolean> {
    const target = await prisma.financialTarget.findFirst({
      where: {
        id: financialTargetId,
        householdId,
      },
      select: { id: true },
    });
    return target !== null;
  }

  public async create(
    householdId: string,
    input: CreatePhysicalAssetRecordInput,
  ): Promise<PhysicalAssetEntity> {
    return prisma.$transaction(async (tx) => {
      if (input.financialTargetId !== null) {
        await requireActiveFinancialTargetTx(
          tx,
          householdId,
          input.financialTargetId,
        );
      }

      const row = await tx.physicalAsset.create({
        data: {
          householdId,
          assetType: input.assetType,
          name: input.name,
          detail: input.detail,
          acquisitionValue: new Prisma.Decimal(
            input.acquisitionValue.toDecimalString(),
          ),
          currentValue: new Prisma.Decimal(
            input.currentValue.toDecimalString(),
          ),
          annualDepreciationRate:
            input.annualDepreciationRate !== null
              ? new Prisma.Decimal(input.annualDepreciationRate)
              : null,
          annualAppreciationRate:
            input.annualAppreciationRate !== null
              ? new Prisma.Decimal(input.annualAppreciationRate)
              : null,
          annualTaxAmount:
            input.annualTaxAmount !== null
              ? new Prisma.Decimal(input.annualTaxAmount.toDecimalString())
              : null,
          financialTargetId: input.financialTargetId,
          acquiredAt: input.acquiredAt,
        },
      });

      if (input.financialTargetId !== null) {
        await applyFinancialTargetDeltasTx(tx, householdId, [
          {
            financialTargetId: input.financialTargetId,
            delta: input.currentValue,
          },
        ]);
      }

      return mapPhysicalAsset(row);
    });
  }

  public async update(
    householdId: string,
    assetId: string,
    input: UpdatePhysicalAssetRecordInput,
  ): Promise<PhysicalAssetEntity | null> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.physicalAsset.findFirst({
        where: {
          id: assetId,
          householdId,
        },
      });
      if (!existing) {
        return null;
      }

      const nextFinancialTargetId =
        input.financialTargetId !== undefined
          ? input.financialTargetId
          : existing.financialTargetId;
      const existingCurrentValue = Money.fromDecimalLike(existing.currentValue);
      const nextCurrentValue = input.currentValue ?? existingCurrentValue;

      if (
        nextFinancialTargetId !== null &&
        nextFinancialTargetId !== existing.financialTargetId
      ) {
        await requireActiveFinancialTargetTx(
          tx,
          householdId,
          nextFinancialTargetId,
        );
      }

      const result = await tx.physicalAsset.updateMany({
        where: {
          id: assetId,
          householdId,
        },
        data: {
          ...(input.assetType !== undefined
            ? { assetType: input.assetType }
            : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.detail !== undefined ? { detail: input.detail } : {}),
          ...(input.acquisitionValue !== undefined
            ? {
                acquisitionValue: new Prisma.Decimal(
                  input.acquisitionValue.toDecimalString(),
                ),
              }
            : {}),
          ...(input.currentValue !== undefined
            ? {
                currentValue: new Prisma.Decimal(
                  input.currentValue.toDecimalString(),
                ),
              }
            : {}),
          ...(input.annualDepreciationRate !== undefined
            ? {
                annualDepreciationRate:
                  input.annualDepreciationRate !== null
                    ? new Prisma.Decimal(input.annualDepreciationRate)
                    : null,
              }
            : {}),
          ...(input.annualAppreciationRate !== undefined
            ? {
                annualAppreciationRate:
                  input.annualAppreciationRate !== null
                    ? new Prisma.Decimal(input.annualAppreciationRate)
                    : null,
              }
            : {}),
          ...(input.annualTaxAmount !== undefined
            ? {
                annualTaxAmount:
                  input.annualTaxAmount !== null
                    ? new Prisma.Decimal(
                        input.annualTaxAmount.toDecimalString(),
                      )
                    : null,
              }
            : {}),
          ...(input.financialTargetId !== undefined
            ? { financialTargetId: input.financialTargetId }
            : {}),
          ...(input.acquiredAt !== undefined
            ? { acquiredAt: input.acquiredAt }
            : {}),
        },
      });

      if (result.count === 0) {
        return null;
      }

      const targetDeltas: FinancialTargetDelta[] = [];
      if (existing.financialTargetId !== null) {
        targetDeltas.push({
          financialTargetId: existing.financialTargetId,
          delta: existingCurrentValue.negate(),
        });
      }
      if (nextFinancialTargetId !== null) {
        targetDeltas.push({
          financialTargetId: nextFinancialTargetId,
          delta: nextCurrentValue,
        });
      }
      if (targetDeltas.length > 0) {
        await applyFinancialTargetDeltasTx(tx, householdId, targetDeltas);
      }

      const updated = await tx.physicalAsset.findFirst({
        where: {
          id: assetId,
          householdId,
        },
      });
      return updated ? mapPhysicalAsset(updated) : null;
    });
  }

  public async delete(
    householdId: string,
    assetId: string,
  ): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.physicalAsset.findFirst({
        where: {
          id: assetId,
          householdId,
        },
      });
      if (!existing) {
        return false;
      }

      if (existing.financialTargetId !== null) {
        await applyFinancialTargetDeltasTx(tx, householdId, [
          {
            financialTargetId: existing.financialTargetId,
            delta: Money.fromDecimalLike(existing.currentValue).negate(),
          },
        ]);
      }

      const result = await tx.physicalAsset.deleteMany({
        where: {
          id: assetId,
          householdId,
        },
      });
      return result.count > 0;
    });
  }

  public async loadNetWorthDataset(
    householdId: string,
    options?: {
      visibleMemberIds?: readonly string[];
    },
  ): Promise<NetWorthDataset> {
    const visibleIds = options?.visibleMemberIds;

    const [accountRows, investmentRows, marketValueRows, physicalRows, loanRows] =
      await Promise.all([
        prisma.account.findMany({
          where: {
            householdId,
            isActive: true,
            ...(visibleIds !== undefined
              ? {
                  OR: [
                    { isShared: true },
                    { ownerMemberId: { in: [...visibleIds] } },
                  ],
                }
              : {}),
          },
          orderBy: [{ type: "asc" }, { name: "asc" }],
        }),
        prisma.investment.findMany({
          where: {
            householdId,
            ...(visibleIds !== undefined
              ? {
                  transaction: {
                    memberId: { in: [...visibleIds] },
                  },
                }
              : {}),
          },
          include: {
            transaction: true,
          },
          orderBy: [{ transaction: { date: "asc" } }, { createdAt: "asc" }],
        }),
        prisma.assetMarketValue.findMany({
          where: { householdId },
        }),
        prisma.physicalAsset.findMany({
          where: { householdId },
          orderBy: [{ assetType: "asc" }, { name: "asc" }],
        }),
        prisma.loan.findMany({
          where: {
            householdId,
            status: "ACTIVE",
            ...(visibleIds !== undefined
              ? {
                  OR: [
                    { accountId: null },
                    { account: { is: { isShared: true } } },
                    {
                      account: {
                        is: {
                          ownerMemberId: { in: [...visibleIds] },
                        },
                      },
                    },
                  ],
                }
              : {}),
          },
          select: {
            id: true,
            type: true,
            remainingPrincipal: true,
            status: true,
          },
        }),
      ]);

    const loans: NetWorthLoanSnapshot[] = loanRows.map((row) => ({
      id: row.id,
      type: row.type,
      remainingPrincipal: Money.fromDecimalLike(row.remainingPrincipal),
      status: row.status,
    }));

    return {
      accounts: accountRows.map(mapAccount),
      investments: investmentRows.map(mapInvestmentWithTransaction),
      marketValues: marketValueRows.map(mapMarketValue),
      physicalAssets: physicalRows.map(mapPhysicalAsset),
      loans,
    };
  }
}

export const physicalAssetRepository = new PrismaPhysicalAssetRepository();
