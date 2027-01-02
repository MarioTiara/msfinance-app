import {
  Prisma,
  type Account,
  type Category,
  type Loan,
  type LoanInstallment,
  type Transaction,
} from "@prisma/client";
import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import { evaluateAndCreateOverBudgetAlertsTx } from "@/modules/analytics/infrastructure/prisma-notification.repository";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type {
  CategoryEntity,
  CategoryType,
} from "@/modules/budgeting/domain/category.entity";
import { ensureMonthlyBudgetAutoCarryoverTx } from "@/modules/budgeting/infrastructure/prisma-monthly-budget.repository";
import type {
  LoanEntity,
  LoanInstallmentEntity,
  LoanStatus,
} from "@/modules/debt/domain/loan.entity";
import type { FinancialTargetDelta } from "@/modules/wealth/domain/financial-target.entity";
import type {
  InvestmentInstrumentType,
  InvestmentWithTransactionEntity,
} from "@/modules/wealth/domain/investment.entity";
import {
  applyFinancialTargetDeltasTx,
  requireActiveFinancialTargetTx,
} from "@/modules/wealth/infrastructure/prisma-financial-target.repository";
import { resolveAndValidateEventBudgetLinkTx } from "@/modules/wealth/infrastructure/prisma-event-budget.repository";
import type {
  CreateTransactionLineInput,
  LedgerRepository,
  LedgerUnitOfWork,
  ListTransactionsFilter,
  ListTransactionsResult,
  LoanInstallmentWithLoan,
  QuickAddCategoryData,
  UpdateTransactionData,
} from "@/modules/ledger/domain/ledger.repository";
import type {
  AccountBalanceDelta,
  TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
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

function mapLoan(row: Loan): LoanEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    accountId: row.accountId,
    categoryId: row.categoryId,
    name: row.name,
    type: row.type,
    paymentScheme: row.paymentScheme,
    principalAmount: Money.fromDecimalLike(row.principalAmount),
    totalPayable: Money.fromDecimalLike(row.totalPayable),
    remainingPrincipal: Money.fromDecimalLike(row.remainingPrincipal),
    tenorMonth: row.tenorMonth,
    installmentAmount: Money.fromDecimalLike(row.installmentAmount),
    interestRate:
      row.interestRate !== null
        ? Money.fromDecimalLike(row.interestRate).toDecimalString()
        : null,
    dueDay: row.dueDay,
    status: row.status,
    startDate: row.startDate,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLoanInstallment(row: LoanInstallment): LoanInstallmentEntity {
  return {
    id: row.id,
    householdId: row.householdId,
    loanId: row.loanId,
    installmentNo: row.installmentNo,
    dueDate: row.dueDate,
    principalAmount: Money.fromDecimalLike(row.principalAmount),
    interestAmount: Money.fromDecimalLike(row.interestAmount),
    totalAmount: Money.fromDecimalLike(row.totalAmount),
    status: row.status,
    paidAt: row.paidAt,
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
        financialTargetId: input.financialTargetId ?? null,
        eventBudgetId: input.eventBudgetId ?? null,
        eventBudgetItemId: input.eventBudgetItemId ?? null,
        loanInstallmentId: input.loanInstallmentId ?? null,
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
        ...(input.financialTargetId !== undefined
          ? { financialTargetId: input.financialTargetId }
          : {}),
        ...(input.eventBudgetId !== undefined
          ? { eventBudgetId: input.eventBudgetId }
          : {}),
        ...(input.eventBudgetItemId !== undefined
          ? { eventBudgetItemId: input.eventBudgetItemId }
          : {}),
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

  public async evaluateBudgetThresholdAlerts(
    householdId: string,
    periodYm: string,
    categoryId: string,
  ): Promise<CreatedBudgetAlertDispatch[]> {
    return evaluateAndCreateOverBudgetAlertsTx(
      this.tx,
      householdId,
      periodYm,
      categoryId,
    );
  }

  public async findLoanInstallmentWithLoan(
    householdId: string,
    installmentId: string,
  ): Promise<LoanInstallmentWithLoan | null> {
    const row = await this.tx.loanInstallment.findFirst({
      where: {
        id: installmentId,
        householdId,
      },
      include: {
        loan: true,
      },
    });

    if (!row || row.loan.householdId !== householdId) {
      return null;
    }

    const unpaidInstallmentsCount = await this.tx.loanInstallment.count({
      where: {
        householdId,
        loanId: row.loanId,
        status: "UNPAID",
      },
    });

    return {
      installment: mapLoanInstallment(row),
      loan: mapLoan(row.loan),
      unpaidInstallmentsCount,
    };
  }

  public async markLoanInstallmentPaid(
    householdId: string,
    installmentId: string,
    paidAt: Date,
  ): Promise<LoanInstallmentEntity> {
    const result = await this.tx.loanInstallment.updateMany({
      where: {
        id: installmentId,
        householdId,
        status: "UNPAID",
      },
      data: {
        status: "PAID",
        paidAt,
      },
    });

    if (result.count !== 1) {
      throw new ConflictError(
        "This loan installment has already been paid",
        "INSTALLMENT_ALREADY_PAID",
      );
    }

    const updated = await this.tx.loanInstallment.findFirst({
      where: {
        id: installmentId,
        householdId,
      },
    });
    if (!updated) {
      throw new NotFoundError(
        "Loan installment not found",
        "INSTALLMENT_NOT_FOUND",
      );
    }

    return mapLoanInstallment(updated);
  }

  public async markLoanInstallmentUnpaid(
    householdId: string,
    installmentId: string,
  ): Promise<LoanInstallmentEntity> {
    const result = await this.tx.loanInstallment.updateMany({
      where: {
        id: installmentId,
        householdId,
      },
      data: {
        status: "UNPAID",
        paidAt: null,
      },
    });

    if (result.count !== 1) {
      throw new NotFoundError(
        "Loan installment not found during rollback",
        "INSTALLMENT_NOT_FOUND",
      );
    }

    const updated = await this.tx.loanInstallment.findFirst({
      where: {
        id: installmentId,
        householdId,
      },
    });
    if (!updated) {
      throw new NotFoundError(
        "Loan installment not found during rollback",
        "INSTALLMENT_NOT_FOUND",
      );
    }

    return mapLoanInstallment(updated);
  }

  public async updateLoanRemainingAndStatus(
    householdId: string,
    loanId: string,
    remainingPrincipal: Money,
    status: LoanStatus,
  ): Promise<LoanEntity> {
    const result = await this.tx.loan.updateMany({
      where: {
        id: loanId,
        householdId,
      },
      data: {
        remainingPrincipal: new Prisma.Decimal(
          remainingPrincipal.toDecimalString(),
        ),
        status,
      },
    });

    if (result.count !== 1) {
      throw new NotFoundError("Loan not found", "LOAN_NOT_FOUND");
    }

    const updated = await this.tx.loan.findFirst({
      where: {
        id: loanId,
        householdId,
      },
    });
    if (!updated) {
      throw new NotFoundError("Loan not found", "LOAN_NOT_FOUND");
    }

    return mapLoan(updated);
  }

  public async setCreditCardAvailableLimit(
    householdId: string,
    accountId: string,
    availableLimit: Money,
  ): Promise<AccountEntity> {
    const result = await this.tx.account.updateMany({
      where: {
        id: accountId,
        householdId,
        type: "CREDIT_CARD",
      },
      data: {
        availableLimit: new Prisma.Decimal(availableLimit.toDecimalString()),
      },
    });

    if (result.count !== 1) {
      throw new NotFoundError(
        "Credit card account not found during limit update",
        "CREDIT_CARD_ACCOUNT_NOT_FOUND",
      );
    }

    const updated = await this.tx.account.findFirst({
      where: {
        id: accountId,
        householdId,
      },
    });
    if (!updated) {
      throw new NotFoundError(
        "Credit card account not found during limit update",
        "CREDIT_CARD_ACCOUNT_NOT_FOUND",
      );
    }

    return mapAccount(updated);
  }

  public async findInvestmentByTransactionId(
    householdId: string,
    transactionId: string,
  ): Promise<InvestmentWithTransactionEntity | null> {
    const row = await this.tx.investment.findFirst({
      where: {
        householdId,
        transactionId,
      },
      include: {
        transaction: true,
      },
    });

    if (!row) {
      return null;
    }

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
    });

    return rows.map((row) => ({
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
    }));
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

  public async resolveAndValidateEventBudgetLink(
    householdId: string,
    eventBudgetId: string | null,
    eventBudgetItemId: string | null,
  ): Promise<{
    eventBudgetId: string | null;
    eventBudgetItemId: string | null;
  }> {
    return resolveAndValidateEventBudgetLinkTx(
      this.tx,
      householdId,
      eventBudgetId,
      eventBudgetItemId,
    );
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
      ...(filter.eventBudgetId ? { eventBudgetId: filter.eventBudgetId } : {}),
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
