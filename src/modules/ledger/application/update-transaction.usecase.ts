import type { LedgerRepository } from "@/modules/ledger/domain/ledger.repository";
import {
  formatPeriodYm,
  isCoreTransactionType,
} from "@/modules/ledger/domain/transaction.entity";
import {
  computeAdjustmentDelta,
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
  mergeBalanceDeltas,
  validateCoreTransactionRules,
} from "@/modules/ledger/domain/transaction.rules";
import {
  toTransactionDto,
  type TransactionDto,
  type UpdateTransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import {
  assertCategoryAccess,
  isCategoryRestrictedMember,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import {
  requireUsableAccount,
  requireValidCategoryForType,
} from "./ledger-validation.helper";

export class UpdateTransactionUseCase {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  public async execute(
    ctx: TenantContext,
    transactionId: string,
    input: UpdateTransactionDto,
  ): Promise<TransactionDto> {
    requireMenuAccess(ctx, "transactions");

    return this.ledgerRepository.runInTransaction(async (uow) => {
      const existing = await uow.findTransactionById(
        ctx.householdId,
        transactionId,
      );
      if (!existing) {
        throw new NotFoundError("Transaction not found", "TRANSACTION_NOT_FOUND");
      }

      if (!isCoreTransactionType(existing.type)) {
        throw new ValidationError(
          `Editing ${existing.type} transactions is not supported via this endpoint`,
          [],
          "UNSUPPORTED_TRANSACTION_TYPE",
        );
      }

      if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only edit your own transactions",
          "OWNER_REQUIRED",
        );
      }

      if (isCategoryRestrictedMember(ctx)) {
        assertCategoryAccess(ctx, existing.categoryId);
      }

      if (
        input.actualBalance !== undefined &&
        existing.type !== "ADJUSTMENT"
      ) {
        throw new ValidationError(
          "actualBalance is only supported when editing ADJUSTMENT transactions",
          [{ field: "actualBalance", message: "Only allowed for ADJUSTMENT" }],
        );
      }

      const nextDate = input.date ?? existing.date;
      const nextSourceId =
        input.accountSourceId !== undefined
          ? input.accountSourceId
          : existing.accountSourceId;
      const nextDestId =
        input.accountDestId !== undefined
          ? input.accountDestId
          : existing.accountDestId;
      const nextCategoryId =
        input.categoryId !== undefined ? input.categoryId : existing.categoryId;
      const nextIsReimbursable =
        input.isReimbursable ?? existing.isReimbursable;
      const nextIsSplit = input.isSplit ?? existing.isSplit;
      const nextNote = input.note !== undefined ? input.note : existing.note;

      // Validate accounts if newly set, changed, or member is category-restricted
      const isRestricted = isCategoryRestrictedMember(ctx);
      if (isRestricted) {
        assertCategoryAccess(ctx, nextCategoryId);
      }

      if (
        nextSourceId !== null &&
        (isRestricted || nextSourceId !== existing.accountSourceId)
      ) {
        await requireUsableAccount(uow, ctx, nextSourceId);
      }
      const nextDestAccount =
        nextDestId !== null &&
        (isRestricted ||
          nextDestId !== existing.accountDestId ||
          input.actualBalance !== undefined)
          ? await requireUsableAccount(uow, ctx, nextDestId)
          : null;

      // Compute rollback deltas for the existing persisted transaction
      const rollbackDeltas = invertBalanceDeltas(
        computeTransactionBalanceDeltas(existing),
      );

      // Resolve next amount (recalculating ADJUSTMENT delta if actualBalance supplied)
      let nextAmount: Money;
      if (existing.type === "ADJUSTMENT" && input.actualBalance !== undefined) {
        if (!nextDestAccount) {
          throw new ValidationError(
            "ADJUSTMENT transactions require accountDestId",
            [{ field: "accountDestId", message: "Required for ADJUSTMENT" }],
          );
        }
        // Account balance prior to this adjustment transaction
        const rollbackForTarget =
          rollbackDeltas.find((d) => d.accountId === nextDestAccount.id)
            ?.delta ?? Money.zero();
        const balanceBeforeTx = nextDestAccount.balance.add(rollbackForTarget);
        nextAmount = computeAdjustmentDelta(
          balanceBeforeTx,
          input.actualBalance,
        );
      } else {
        nextAmount = input.amount ?? existing.amount;
      }

      validateCoreTransactionRules({
        type: existing.type,
        amount: nextAmount,
        accountSourceId: nextSourceId,
        accountDestId: nextDestId,
        isReimbursable: nextIsReimbursable,
        isSplit: nextIsSplit,
      });

      // Validate category if changed
      if (nextCategoryId !== existing.categoryId && nextCategoryId !== null) {
        if (existing.type === "TRANSFER" || existing.type === "ADJUSTMENT") {
          throw new ValidationError(
            `${existing.type} transactions cannot be assigned a budget category`,
            [
              {
                field: "categoryId",
                message: `Must be null for ${existing.type}`,
              },
            ],
          );
        }
        const expectedCatType =
          existing.type === "INCOME" ? "INCOME" : "EXPENSE";
        await requireValidCategoryForType(
          uow,
          ctx.householdId,
          nextCategoryId,
          expectedCatType,
        );
      }

      // Compute forward deltas & net deltas for atomic recalculation
      const forwardDeltas = computeTransactionBalanceDeltas({
        type: existing.type,
        amount: nextAmount,
        accountSourceId: nextSourceId,
        accountDestId: nextDestId,
      });
      const netDeltas = mergeBalanceDeltas([
        ...rollbackDeltas,
        ...forwardDeltas,
      ]);

      await uow.applyAccountBalanceDeltas(ctx.householdId, netDeltas);

      const updated = await uow.updateTransaction(
        ctx.householdId,
        transactionId,
        {
          date: nextDate,
          periodYm: formatPeriodYm(nextDate),
          amount: nextAmount,
          categoryId: nextCategoryId,
          accountSourceId: nextSourceId,
          accountDestId: nextDestId,
          isReimbursable: nextIsReimbursable,
          isSplit: nextIsSplit,
          note: nextNote,
          updatedBy: ctx.memberId,
        },
      );

      if (!updated) {
        throw new NotFoundError("Transaction not found", "TRANSACTION_NOT_FOUND");
      }

      return toTransactionDto(updated);
    });
  }
}
