import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import { isAccountVisibleToMember } from "@/modules/budgeting/domain/account.entity";
import {
  computeDebtPaymentEffects,
  computeDebtPaymentRollbackEffects,
} from "@/modules/debt/domain/loan.rules";
import {
  toLoanInstallmentDto,
  type DebtPaymentLoanSnapshotDto,
  type LoanInstallmentDto,
} from "@/modules/debt/interface/loan.dto";
import type { LedgerUnitOfWork } from "@/modules/ledger/domain/ledger.repository";
import {
  formatPeriodYm,
  type TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import { computeTransactionBalanceDeltas } from "@/modules/ledger/domain/transaction.rules";
import {
  toTransactionDto,
  type DebtPaymentResultSnapshotDto,
  type TransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import {
  assertCategoryAccess,
  getVisibleMemberIds,
  isCategoryRestrictedMember,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";
import type { Money } from "@/shared/domain/money";
import {
  requireUsableAccount,
  requireValidCategoryForType,
} from "./ledger-validation.helper";

export interface ExecuteDebtPaymentInput {
  expectedLoanId?: string;
  loanInstallmentId: string;
  accountSourceId: string;
  amount: Money | null;
  date: Date;
  categoryId: string | null;
  memberId?: string;
  note: string | null;
}

export interface ExecuteDebtPaymentResult {
  transaction: TransactionDto;
  loan: DebtPaymentLoanSnapshotDto;
  installment: LoanInstallmentDto;
  budgetAlerts?: CreatedBudgetAlertDispatch[];
}

/**
 * Shared atomic orchestration for recording a DEBT_PAYMENT inside a single
 * LedgerUnitOfWork (`prisma.$transaction`). Used by both:
 * - POST /api/v1/loans/[id]/installments/[installmentId]/pay
 * - POST /api/v1/transactions (type: "DEBT_PAYMENT")
 */
export async function executeDebtPaymentInUow(
  uow: LedgerUnitOfWork,
  ctx: TenantContext,
  input: ExecuteDebtPaymentInput,
): Promise<ExecuteDebtPaymentResult> {
  // 1. Resolve attributed member
  let targetMemberId = ctx.memberId;
  if (input.memberId !== undefined && input.memberId !== ctx.memberId) {
    if (ctx.role !== "OWNER") {
      throw new ForbiddenError(
        "Members can only record debt payments for themselves",
        "OWNER_REQUIRED",
      );
    }
    const memberExists = await uow.memberExistsInHousehold(
      ctx.householdId,
      input.memberId,
    );
    if (!memberExists) {
      throw new ValidationError(
        "memberId must belong to your household",
        [
          {
            field: "memberId",
            message: "Member does not exist in your household",
          },
        ],
        "INVALID_MEMBER",
      );
    }
    targetMemberId = input.memberId;
  }

  // 2. Validate source payment account (existence, active, household scope, visibility)
  const sourceAccount = await requireUsableAccount(
    uow,
    ctx,
    input.accountSourceId,
  );

  // 3. Load installment + parent loan scoped by householdId
  const record = await uow.findLoanInstallmentWithLoan(
    ctx.householdId,
    input.loanInstallmentId,
  );
  if (!record) {
    throw new NotFoundError(
      "Loan installment not found",
      "INSTALLMENT_NOT_FOUND",
    );
  }
  if (
    input.expectedLoanId !== undefined &&
    record.loan.id !== input.expectedLoanId
  ) {
    throw new NotFoundError(
      "Loan installment not found for this loan",
      "INSTALLMENT_NOT_FOUND",
    );
  }

  // 4. Load linked Credit Card account if applicable & enforce personal CC visibility
  const creditCardAccount =
    record.loan.type === "CREDIT_CARD" && record.loan.accountId !== null
      ? await uow.findAccountById(ctx.householdId, record.loan.accountId)
      : null;

  if (
    creditCardAccount !== null &&
    ctx.role !== "OWNER" &&
    !isAccountVisibleToMember(
      creditCardAccount,
      ctx.role,
      getVisibleMemberIds(ctx),
    )
  ) {
    throw new ForbiddenError(
      "You do not have permission to pay a loan on this personal credit card",
      "ACCOUNT_VISIBILITY_DENIED",
    );
  }

  // 5. Compute pure domain effects (validates status, same-account, principal reduction, CC limit restoration)
  const effects = computeDebtPaymentEffects({
    loan: record.loan,
    installment: record.installment,
    unpaidInstallmentsCount: record.unpaidInstallmentsCount,
    accountSourceId: sourceAccount.id,
    paymentAmount: input.amount,
    creditCardLimits:
      creditCardAccount !== null
        ? {
            creditLimit: creditCardAccount.creditLimit,
            availableLimit: creditCardAccount.availableLimit,
          }
        : null,
  });

  // 6. Resolve linked Expense category (explicit override or inherited from loan.categoryId)
  let resolvedCategoryId: string | null = null;
  if (input.categoryId !== null) {
    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, input.categoryId);
    }
    const category = await requireValidCategoryForType(
      uow,
      ctx.householdId,
      input.categoryId,
      "EXPENSE",
    );
    resolvedCategoryId = category.id;
  } else {
    resolvedCategoryId = record.loan.categoryId;
    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, resolvedCategoryId);
    }
  }

  // 7. Execute all cross-module mutations atomically inside the shared transaction
  const paidInstallment = await uow.markLoanInstallmentPaid(
    ctx.householdId,
    record.installment.id,
    input.date,
  );

  const updatedLoan = await uow.updateLoanRemainingAndStatus(
    ctx.householdId,
    record.loan.id,
    effects.nextRemainingPrincipal,
    effects.nextLoanStatus,
  );

  let updatedCcAvailableLimit: string | null =
    creditCardAccount?.availableLimit?.toDecimalString() ?? null;
  if (
    effects.nextCreditCardAvailableLimit !== null &&
    creditCardAccount !== null
  ) {
    const updatedCc = await uow.setCreditCardAvailableLimit(
      ctx.householdId,
      creditCardAccount.id,
      effects.nextCreditCardAvailableLimit,
    );
    updatedCcAvailableLimit =
      updatedCc.availableLimit?.toDecimalString() ?? null;
  }

  const periodYm = formatPeriodYm(input.date);
  const resolvedNote =
    input.note ??
    `Debt payment: ${record.loan.name} (#${record.installment.installmentNo}/${record.loan.tenorMonth})`;

  const tx = await uow.createTransaction(ctx.householdId, {
    memberId: targetMemberId,
    date: input.date,
    periodYm,
    type: "DEBT_PAYMENT",
    amount: effects.resolvedAmount,
    categoryId: resolvedCategoryId,
    accountSourceId: sourceAccount.id,
    accountDestId: null,
    loanInstallmentId: record.installment.id,
    isReimbursable: false,
    isSplit: false,
    note: resolvedNote,
    createdBy: ctx.memberId,
  });

  const deltas = computeTransactionBalanceDeltas(tx);
  await uow.applyAccountBalanceDeltas(ctx.householdId, deltas);

  // Trigger zero-friction Auto-Carryover so MonthlyBudget tracks linked bill category actuals
  let budgetAlerts: CreatedBudgetAlertDispatch[] = [];
  if (resolvedCategoryId !== null) {
    await uow.ensureMonthlyBudgetForPeriod(ctx.householdId, periodYm);
    if (uow.evaluateBudgetThresholdAlerts) {
      budgetAlerts = await uow.evaluateBudgetThresholdAlerts(
        ctx.householdId,
        periodYm,
        resolvedCategoryId,
      );
    }
  }

  return {
    transaction: toTransactionDto(tx),
    loan: {
      id: updatedLoan.id,
      name: updatedLoan.name,
      status: updatedLoan.status,
      remainingPrincipal: updatedLoan.remainingPrincipal.toDecimalString(),
      accountId: updatedLoan.accountId,
      accountAvailableLimit: updatedCcAvailableLimit,
    },
    installment: toLoanInstallmentDto(paidInstallment),
    budgetAlerts,
  };
}

/**
 * Reverses the debt-module side effects of a deleted DEBT_PAYMENT transaction
 * inside the same atomic LedgerUnitOfWork.
 */
export async function rollbackDebtPaymentInUow(
  uow: LedgerUnitOfWork,
  ctx: TenantContext,
  existing: TransactionEntity,
): Promise<DebtPaymentResultSnapshotDto | undefined> {
  if (existing.loanInstallmentId === null) {
    return undefined;
  }

  const record = await uow.findLoanInstallmentWithLoan(
    ctx.householdId,
    existing.loanInstallmentId,
  );
  if (!record) {
    return undefined;
  }

  const creditCardAccount =
    record.loan.type === "CREDIT_CARD" && record.loan.accountId !== null
      ? await uow.findAccountById(ctx.householdId, record.loan.accountId)
      : null;

  if (
    creditCardAccount !== null &&
    ctx.role !== "OWNER" &&
    !isAccountVisibleToMember(
      creditCardAccount,
      ctx.role,
      getVisibleMemberIds(ctx),
    )
  ) {
    throw new ForbiddenError(
      "You do not have permission to reverse a payment on this personal credit card",
      "ACCOUNT_VISIBILITY_DENIED",
    );
  }

  const rollbackEffects = computeDebtPaymentRollbackEffects({
    loan: record.loan,
    installment: record.installment,
    creditCardAvailableLimit: creditCardAccount?.availableLimit ?? null,
  });

  const revertedInstallment = await uow.markLoanInstallmentUnpaid(
    ctx.householdId,
    record.installment.id,
  );

  const revertedLoan = await uow.updateLoanRemainingAndStatus(
    ctx.householdId,
    record.loan.id,
    rollbackEffects.nextRemainingPrincipal,
    rollbackEffects.nextLoanStatus,
  );

  let revertedCcAvailableLimit: string | null =
    creditCardAccount?.availableLimit?.toDecimalString() ?? null;
  if (
    rollbackEffects.nextCreditCardAvailableLimit !== null &&
    creditCardAccount !== null
  ) {
    const updatedCc = await uow.setCreditCardAvailableLimit(
      ctx.householdId,
      creditCardAccount.id,
      rollbackEffects.nextCreditCardAvailableLimit,
    );
    revertedCcAvailableLimit =
      updatedCc.availableLimit?.toDecimalString() ?? null;
  }

  return {
    loan: {
      id: revertedLoan.id,
      name: revertedLoan.name,
      status: revertedLoan.status,
      remainingPrincipal: revertedLoan.remainingPrincipal.toDecimalString(),
      accountId: revertedLoan.accountId,
      accountAvailableLimit: revertedCcAvailableLimit,
    },
    installment: toLoanInstallmentDto(revertedInstallment),
  };
}
