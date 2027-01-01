import {
  Prisma,
  type Account,
  type AssetMarketValue,
  type Investment,
  type Transaction,
} from "@prisma/client";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import type { FinancialTargetDelta } from "@/modules/wealth/domain/financial-target.entity";
import type {
  AssetMarketValueEntity,
  InvestmentInstrumentType,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import {
  applyFinancialTargetDeltasTx,
  requireActiveFinancialTargetTx,
} from "@/modules/wealth/infrastructure/prisma-financial-target.repository";
import type {
  CreateInvestmentTxInput,
  InvestmentRepository,
  InvestmentUnitOfWork,
  ListInvestmentsFilter,
} from "@/modules/wealth/domain/investment.repository";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { ConflictError, NotFoundError } from "@/shared/domain/errors";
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

class PrismaInvestmentUnitOfWork implements InvestmentUnitOfWork {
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

  public async financialTargetExistsInHousehold(
    householdId: string,
    financialTargetId: string,
  ): Promise<boolean> {
    const target = await this.tx.financialTarget.findFirst({
      where: {
        id: financialTargetId,
        householdId,
      },
      select: { id: true },
    });
    return target !== null;
  }

  public async requireActiveFinancialTarget(
    householdId: string,
    financialTargetId: string,
  ): Promise<void> {
    await requireActiveFinancialTargetTx(
      this.tx,
      householdId,
      financialTargetId,
    );
  }

  public async applyFinancialTargetDeltas(
    householdId: string,
    deltas: readonly FinancialTargetDelta[],
  ): Promise<void> {
    await applyFinancialTargetDeltasTx(this.tx, householdId, deltas);
  }

  public async listInstrumentInvestments(
    householdId: string,
    instrumentType: InvestmentInstrumentType,
    tickerOrName: string,
  ): Promise<InvestmentWithTransactionEntity[]> {
    const rows = await this.tx.investment.findMany({
      where: {
        householdId,
        instrumentType,
        tickerOrName: {
          equals: tickerOrName,
          mode: "insensitive",
        },
      },
      include: {
        transaction: true,
      },
      orderBy: [{ transaction: { date: "asc" } }, { createdAt: "asc" }],
    });

    return rows.map(mapInvestmentWithTransaction);
  }

  public async findInvestmentById(
    householdId: string,
    investmentId: string,
  ): Promise<InvestmentWithTransactionEntity | null> {
    const row = await this.tx.investment.findFirst({
      where: {
        id: investmentId,
        householdId,
      },
      include: {
        transaction: true,
      },
    });
    return row ? mapInvestmentWithTransaction(row) : null;
  }

  public async createInvestmentWithTransaction(
    householdId: string,
    input: CreateInvestmentTxInput,
  ): Promise<{
    investment: InvestmentWithTransactionEntity;
    transaction: TransactionEntity;
  }> {
    const transactionRow = await this.tx.transaction.create({
      data: {
        householdId,
        memberId: input.memberId,
        date: input.date,
        periodYm: input.periodYm,
        type: "INVEST",
        amount: new Prisma.Decimal(input.totalAmount.toDecimalString()),
        categoryId: null,
        accountSourceId: input.accountSourceId,
        accountDestId: input.accountDestId,
        financialTargetId: input.financialTargetId,
        isReimbursable: false,
        isSplit: false,
        note: input.note,
        createdBy: input.createdBy,
        updatedBy: null,
      },
    });

    const investmentRow = await this.tx.investment.create({
      data: {
        householdId,
        transactionId: transactionRow.id,
        instrumentType: input.instrumentType,
        tickerOrName: input.tickerOrName,
        action: input.action,
        units: new Prisma.Decimal(input.units),
        unitPrice: new Prisma.Decimal(input.unitPrice.toDecimalString()),
        fee: new Prisma.Decimal(input.fee.toDecimalString()),
        totalAmount: new Prisma.Decimal(input.totalAmount.toDecimalString()),
        financialTargetId: input.financialTargetId,
      },
      include: {
        transaction: true,
      },
    });

    return {
      investment: mapInvestmentWithTransaction(investmentRow),
      transaction: mapTransaction(transactionRow),
    };
  }

  public async deleteTransactionCascade(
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
}

export class PrismaInvestmentRepository implements InvestmentRepository {
  public async list(
    householdId: string,
    filter?: ListInvestmentsFilter,
  ): Promise<InvestmentWithTransactionEntity[]> {
    const rows = await prisma.investment.findMany({
      where: {
        householdId,
        ...(filter?.instrumentType
          ? { instrumentType: filter.instrumentType }
          : {}),
        ...(filter?.tickerOrName
          ? {
              tickerOrName: {
                equals: filter.tickerOrName,
                mode: "insensitive",
              },
            }
          : {}),
        ...(filter?.action ? { action: filter.action } : {}),
        ...(filter?.financialTargetId
          ? { financialTargetId: filter.financialTargetId }
          : {}),
        ...(filter?.visibleMemberIds !== undefined
          ? {
              transaction: {
                memberId: { in: [...filter.visibleMemberIds] },
              },
            }
          : {}),
      },
      include: {
        transaction: true,
      },
      orderBy: [{ transaction: { date: "desc" } }, { createdAt: "desc" }],
    });

    return rows.map(mapInvestmentWithTransaction);
  }

  public async findById(
    householdId: string,
    investmentId: string,
  ): Promise<InvestmentWithTransactionEntity | null> {
    const row = await prisma.investment.findFirst({
      where: {
        id: investmentId,
        householdId,
      },
      include: {
        transaction: true,
      },
    });
    return row ? mapInvestmentWithTransaction(row) : null;
  }

  public async listMarketValues(
    householdId: string,
    filter?: {
      instrumentType?: InvestmentInstrumentType;
      tickerOrName?: string;
    },
  ): Promise<AssetMarketValueEntity[]> {
    const rows = await prisma.assetMarketValue.findMany({
      where: {
        householdId,
        ...(filter?.instrumentType
          ? { instrumentType: filter.instrumentType }
          : {}),
        ...(filter?.tickerOrName
          ? {
              tickerOrName: {
                equals: filter.tickerOrName,
                mode: "insensitive",
              },
            }
          : {}),
      },
      orderBy: [{ instrumentType: "asc" }, { tickerOrName: "asc" }],
    });

    return rows.map(mapMarketValue);
  }

  public async findMarketValueById(
    householdId: string,
    id: string,
  ): Promise<AssetMarketValueEntity | null> {
    const row = await prisma.assetMarketValue.findFirst({
      where: {
        id,
        householdId,
      },
    });
    return row ? mapMarketValue(row) : null;
  }

  public async findMarketValueByInstrument(
    householdId: string,
    instrumentType: InvestmentInstrumentType,
    tickerOrName: string,
  ): Promise<AssetMarketValueEntity | null> {
    const row = await prisma.assetMarketValue.findFirst({
      where: {
        householdId,
        instrumentType,
        tickerOrName: {
          equals: tickerOrName,
          mode: "insensitive",
        },
      },
    });
    return row ? mapMarketValue(row) : null;
  }

  public async createMarketValue(
    householdId: string,
    input: {
      instrumentType: InvestmentInstrumentType;
      tickerOrName: string;
      currentPrice: Money;
    },
  ): Promise<AssetMarketValueEntity> {
    try {
      const row = await prisma.assetMarketValue.create({
        data: {
          householdId,
          instrumentType: input.instrumentType,
          tickerOrName: input.tickerOrName,
          currentPrice: new Prisma.Decimal(
            input.currentPrice.toDecimalString(),
          ),
        },
      });
      return mapMarketValue(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          `Market value for ${input.instrumentType} "${input.tickerOrName}" already exists`,
          "MARKET_VALUE_ALREADY_EXISTS",
        );
      }
      throw error;
    }
  }

  public async upsertMarketValue(
    householdId: string,
    input: {
      instrumentType: InvestmentInstrumentType;
      tickerOrName: string;
      currentPrice: Money;
    },
  ): Promise<AssetMarketValueEntity> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.assetMarketValue.findFirst({
        where: {
          householdId,
          instrumentType: input.instrumentType,
          tickerOrName: {
            equals: input.tickerOrName,
            mode: "insensitive",
          },
        },
      });

      if (existing) {
        const updated = await tx.assetMarketValue.update({
          where: { id: existing.id },
          data: {
            tickerOrName: input.tickerOrName,
            currentPrice: new Prisma.Decimal(
              input.currentPrice.toDecimalString(),
            ),
          },
        });
        return mapMarketValue(updated);
      }

      const created = await tx.assetMarketValue.create({
        data: {
          householdId,
          instrumentType: input.instrumentType,
          tickerOrName: input.tickerOrName,
          currentPrice: new Prisma.Decimal(
            input.currentPrice.toDecimalString(),
          ),
        },
      });
      return mapMarketValue(created);
    });
  }

  public async updateMarketValue(
    householdId: string,
    id: string,
    input: { currentPrice: Money },
  ): Promise<AssetMarketValueEntity | null> {
    const result = await prisma.assetMarketValue.updateMany({
      where: {
        id,
        householdId,
      },
      data: {
        currentPrice: new Prisma.Decimal(input.currentPrice.toDecimalString()),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findMarketValueById(householdId, id);
  }

  public async deleteMarketValue(
    householdId: string,
    id: string,
  ): Promise<boolean> {
    const result = await prisma.assetMarketValue.deleteMany({
      where: {
        id,
        householdId,
      },
    });
    return result.count > 0;
  }

  public async runInTransaction<T>(
    work: (uow: InvestmentUnitOfWork) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      const uow = new PrismaInvestmentUnitOfWork(tx);
      return work(uow);
    });
  }
}

export const investmentRepository = new PrismaInvestmentRepository();
