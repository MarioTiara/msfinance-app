import { rollbackDebtPaymentInUow } from "./debt-payment.helper";
import type { LedgerRepository } from "@/modules/ledger/domain/ledger.repository";
import { isCoreTransactionType } from "@/modules/ledger/domain/transaction.entity";
import {
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
} from "@/modules/ledger/domain/transaction.rules";
import {
  toBalanceDeltaDto,
  type DeleteTransactionResponseDto,
} from "@/modules/ledger/interface/transaction.dto";
import { computeInvestmentTargetDelta } from "@/modules/wealth/domain/financial-target.rules";
import {
  assertSafeToDeleteInvestment,
  computeNetHeldUnits,
} from "@/modules/wealth/domain/investment.rules";
import {
  assertCategoryAccess,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

export class DeleteTransactionUseCase {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  public async execute(
    ctx: TenantContext,
    transactionId: string,
  ): Promise<DeleteTransactionResponseDto> {
    requireMenuAccess(ctx, "transactions");

    return this.ledgerRepository.runInTransaction(async (uow) => {
      const existing = await uow.findTransactionById(
        ctx.householdId,
        transactionId,
      );
      if (!existing) {
        throw new NotFoundError("Transaction not found", "TRANSACTION_NOT_FOUND");
      }

      if (
        !isCoreTransactionType(existing.type) &&
        existing.type !== "DEBT_PAYMENT" &&
        existing.type !== "INVEST"
      ) {
        throw new ValidationError(
          `Deleting ${existing.type} transactions is not supported via this endpoint`,
          [],
          "UNSUPPORTED_TRANSACTION_TYPE",
        );
      }

      if (existing.type === "DEBT_PAYMENT") {
        requireMenuAccess(ctx, "debt");
      }

      if (existing.type === "INVEST") {
        requireMenuAccess(ctx, "wealth");
      }

      if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only delete your own transactions",
          "OWNER_REQUIRED",
        );
      }

      if (existing.type !== "INVEST") {
        assertCategoryAccess(ctx, existing.categoryId);
      }

      let linkedInvestmentForRollback: Awaited<
        ReturnType<typeof uow.findInvestmentByTransactionId>
      > = null;

      if (existing.type === "INVEST") {
        const linkedInvestment = await uow.findInvestmentByTransactionId(
          ctx.householdId,
          existing.id,
        );
        linkedInvestmentForRollback = linkedInvestment;
        if (linkedInvestment) {
          const instrumentRecords = await uow.listInstrumentInvestments(
            ctx.householdId,
            linkedInvestment.instrumentType,
            linkedInvestment.tickerOrName,
          );
          const currentlyHeld = computeNetHeldUnits(instrumentRecords);
          assertSafeToDeleteInvestment(currentlyHeld, linkedInvestment);
        }
      }

      const rollbackDeltas = invertBalanceDeltas(
        computeTransactionBalanceDeltas(existing),
      );

      await uow.applyAccountBalanceDeltas(ctx.householdId, rollbackDeltas);

      // Roll back FinancialTarget auto-progress on SAVING or INVEST deletion
      if (existing.type === "SAVING" && existing.financialTargetId !== null) {
        await uow.applyFinancialTargetDeltas(ctx.householdId, [
          {
            financialTargetId: existing.financialTargetId,
            delta: existing.amount.negate(),
          },
        ]);
      } else if (
        existing.type === "INVEST" &&
        linkedInvestmentForRollback !== null &&
        linkedInvestmentForRollback.financialTargetId !== null
      ) {
        await uow.applyFinancialTargetDeltas(ctx.householdId, [
          {
            financialTargetId: linkedInvestmentForRollback.financialTargetId,
            delta: computeInvestmentTargetDelta(
              linkedInvestmentForRollback.action,
              linkedInvestmentForRollback.totalAmount,
            ).negate(),
          },
        ]);
      }

      const reversedDebtPayment =
        existing.type === "DEBT_PAYMENT"
          ? await rollbackDebtPaymentInUow(uow, ctx, existing)
          : undefined;

      const deleted = await uow.deleteTransaction(
        ctx.householdId,
        transactionId,
      );
      if (!deleted) {
        throw new NotFoundError("Transaction not found", "TRANSACTION_NOT_FOUND");
      }

      return {
        deleted: true,
        id: transactionId,
        reversedDeltas: rollbackDeltas.map(toBalanceDeltaDto),
        ...(reversedDebtPayment !== undefined ? { reversedDebtPayment } : {}),
      };
    });
  }
}
