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

      if (!isCoreTransactionType(existing.type)) {
        throw new ValidationError(
          `Deleting ${existing.type} transactions is not supported via this endpoint`,
          [],
          "UNSUPPORTED_TRANSACTION_TYPE",
        );
      }

      if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only delete your own transactions",
          "OWNER_REQUIRED",
        );
      }

      assertCategoryAccess(ctx, existing.categoryId);

      const rollbackDeltas = invertBalanceDeltas(
        computeTransactionBalanceDeltas(existing),
      );

      await uow.applyAccountBalanceDeltas(ctx.householdId, rollbackDeltas);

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
      };
    });
  }
}
