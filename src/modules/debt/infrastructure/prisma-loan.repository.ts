import {
  Prisma,
  type Account,
  type Category,
  type Loan,
  type LoanInstallment,
} from "@prisma/client";
import type { AccountEntity } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import type {
  LoanEntity,
  LoanInstallmentEntity,
  LoanSummaryEntity,
  LoanWithInstallmentsEntity,
} from "@/modules/debt/domain/loan.entity";
import type {
  CreateLoanRecordInput,
  ListLoansFilter,
  LoanRepository,
  LoanUnitOfWork,
  UpdateLoanRecordInput,
} from "@/modules/debt/domain/loan.repository";
import { prisma, type PrismaTransactionClient } from "@/shared/db/prisma";
import { NotFoundError, ValidationError } from "@/shared/domain/errors";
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

function mapInstallment(row: LoanInstallment): LoanInstallmentEntity {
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

function mapLoanBase(row: Loan): LoanEntity {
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

function mapLoanWithInstallments(
  row: Loan & { installments: LoanInstallment[] },
): LoanWithInstallmentsEntity {
  return {
    ...mapLoanBase(row),
    installments: row.installments.map(mapInstallment),
  };
}

function mapLoanSummary(
  row: Loan & {
    installments: Pick<LoanInstallment, "status" | "dueDate">[];
  },
): LoanSummaryEntity {
  let paidCount = 0;
  let unpaidCount = 0;
  let nextDueDate: Date | null = null;

  for (const item of row.installments) {
    if (item.status === "PAID") {
      paidCount += 1;
    } else {
      unpaidCount += 1;
      if (nextDueDate === null || item.dueDate < nextDueDate) {
        nextDueDate = item.dueDate;
      }
    }
  }

  return {
    ...mapLoanBase(row),
    progress: {
      totalInstallmentsCount: row.installments.length,
      paidInstallmentsCount: paidCount,
      unpaidInstallmentsCount: unpaidCount,
      nextDueDate,
    },
  };
}

class PrismaLoanUnitOfWork implements LoanUnitOfWork {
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

  public async deductCreditCardAvailableLimit(
    householdId: string,
    accountId: string,
    amount: Money,
  ): Promise<AccountEntity> {
    const deductionDecimal = new Prisma.Decimal(amount.toDecimalString());

    const result = await this.tx.account.updateMany({
      where: {
        id: accountId,
        householdId,
        type: "CREDIT_CARD",
        isActive: true,
        availableLimit: {
          gte: deductionDecimal,
        },
      },
      data: {
        availableLimit: {
          decrement: deductionDecimal,
        },
      },
    });

    if (result.count !== 1) {
      throw new ValidationError(
        "Credit card available limit is insufficient for this loan",
        [
          {
            field: "principalAmount",
            message: "Exceeds available credit card limit",
          },
        ],
        "INSUFFICIENT_CREDIT_LIMIT",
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
        "Credit card account not found after limit deduction",
        "CREDIT_CARD_ACCOUNT_NOT_FOUND",
      );
    }

    return mapAccount(updated);
  }

  public async createLoanWithInstallments(
    householdId: string,
    input: CreateLoanRecordInput,
  ): Promise<LoanWithInstallmentsEntity> {
    const created = await this.tx.loan.create({
      data: {
        householdId,
        accountId: input.accountId,
        categoryId: input.categoryId,
        name: input.name,
        type: input.type,
        paymentScheme: input.paymentScheme,
        principalAmount: new Prisma.Decimal(
          input.principalAmount.toDecimalString(),
        ),
        totalPayable: new Prisma.Decimal(input.totalPayable.toDecimalString()),
        remainingPrincipal: new Prisma.Decimal(
          input.remainingPrincipal.toDecimalString(),
        ),
        tenorMonth: input.tenorMonth,
        installmentAmount: new Prisma.Decimal(
          input.installmentAmount.toDecimalString(),
        ),
        interestRate:
          input.interestRate !== null
            ? new Prisma.Decimal(input.interestRate)
            : null,
        dueDay: input.dueDay,
        status: "ACTIVE",
        startDate: input.startDate,
        installments: {
          create: input.installments.map((item) => ({
            householdId,
            installmentNo: item.installmentNo,
            dueDate: item.dueDate,
            principalAmount: new Prisma.Decimal(
              item.principalAmount.toDecimalString(),
            ),
            interestAmount: new Prisma.Decimal(
              item.interestAmount.toDecimalString(),
            ),
            totalAmount: new Prisma.Decimal(item.totalAmount.toDecimalString()),
            status: "UNPAID",
          })),
        },
      },
      include: {
        installments: {
          orderBy: { installmentNo: "asc" },
        },
      },
    });

    return mapLoanWithInstallments(created);
  }
}

export class PrismaLoanRepository implements LoanRepository {
  public async list(
    householdId: string,
    filter?: ListLoansFilter,
  ): Promise<LoanSummaryEntity[]> {
    const rows = await prisma.loan.findMany({
      where: {
        householdId,
        ...(filter?.status ? { status: filter.status } : {}),
        ...(filter?.type ? { type: filter.type } : {}),
        ...(filter?.paymentScheme
          ? { paymentScheme: filter.paymentScheme }
          : {}),
        ...(filter?.accountId ? { accountId: filter.accountId } : {}),
        ...(filter?.visibleMemberIds !== undefined
          ? {
              OR: [
                { accountId: null },
                { account: { is: { isShared: true } } },
                {
                  account: {
                    is: {
                      ownerMemberId: { in: [...filter.visibleMemberIds] },
                    },
                  },
                },
              ],
            }
          : {}),
        ...(filter?.allowedCategoryIds !== undefined
          ? {
              categoryId: { in: [...filter.allowedCategoryIds] },
            }
          : {}),
      },
      include: {
        installments: {
          select: {
            status: true,
            dueDate: true,
          },
          orderBy: { installmentNo: "asc" },
        },
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });

    return rows.map(mapLoanSummary);
  }

  public async findByIdWithInstallments(
    householdId: string,
    loanId: string,
  ): Promise<LoanWithInstallmentsEntity | null> {
    const row = await prisma.loan.findFirst({
      where: {
        id: loanId,
        householdId,
      },
      include: {
        installments: {
          orderBy: { installmentNo: "asc" },
        },
      },
    });

    return row ? mapLoanWithInstallments(row) : null;
  }

  public async findAccountById(
    householdId: string,
    accountId: string,
  ): Promise<AccountEntity | null> {
    const row = await prisma.account.findFirst({
      where: {
        id: accountId,
        householdId,
      },
    });
    return row ? mapAccount(row) : null;
  }

  public async findCategoryById(
    householdId: string,
    categoryId: string,
  ): Promise<CategoryEntity | null> {
    const row = await prisma.category.findFirst({
      where: {
        id: categoryId,
        householdId,
      },
    });
    return row ? mapCategory(row) : null;
  }

  public async update(
    householdId: string,
    loanId: string,
    input: UpdateLoanRecordInput,
  ): Promise<LoanWithInstallmentsEntity | null> {
    const result = await prisma.loan.updateMany({
      where: {
        id: loanId,
        householdId,
      },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.dueDay !== undefined ? { dueDay: input.dueDay } : {}),
        ...(input.interestRate !== undefined
          ? {
              interestRate:
                input.interestRate !== null
                  ? new Prisma.Decimal(input.interestRate)
                  : null,
            }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findByIdWithInstallments(householdId, loanId);
  }

  public async runInTransaction<T>(
    fn: (uow: LoanUnitOfWork) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      const uow = new PrismaLoanUnitOfWork(tx);
      return fn(uow);
    });
  }
}

export const loanRepository = new PrismaLoanRepository();
