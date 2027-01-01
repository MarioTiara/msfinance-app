import type { LedgerRepository } from "@/modules/ledger/domain/ledger.repository";
import {
  toTransactionDto,
  type ListTransactionsQueryDto,
  type TransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import {
  assertCategoryAccess,
  canViewMember,
  getAllowedCategoryIds,
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, NotFoundError } from "@/shared/domain/errors";

export interface PaginatedTransactionsDto {
  items: TransactionDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
}

export class ListTransactionsUseCase {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  public async execute(
    ctx: TenantContext,
    query: ListTransactionsQueryDto,
  ): Promise<PaginatedTransactionsDto> {
    requireMenuAccess(ctx, "transactions");

    if (
      ctx.role !== "OWNER" &&
      query.memberId !== undefined &&
      !canViewMember(ctx, query.memberId)
    ) {
      throw new ForbiddenError(
        "You are not permitted to view transactions for this member",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx);

    if (allowedCategoryIds !== null && query.categoryId !== undefined) {
      assertCategoryAccess(ctx, query.categoryId);
    }

    const result = await this.ledgerRepository.list(ctx.householdId, {
      periodYm: query.periodYm,
      type: query.type,
      categoryId: query.categoryId,
      accountId: query.accountId,
      memberId: query.memberId,
      eventBudgetId: query.eventBudgetId,
      visibleMemberIds,
      allowedCategoryIds: allowedCategoryIds ?? undefined,
      page: query.page,
      limit: query.limit,
    });

    return {
      items: result.items.map(toTransactionDto),
      meta: {
        page: query.page,
        limit: query.limit,
        total: result.total,
      },
    };
  }
}

export class GetTransactionUseCase {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  public async execute(
    ctx: TenantContext,
    transactionId: string,
  ): Promise<TransactionDto> {
    requireMenuAccess(ctx, "transactions");

    const tx = await this.ledgerRepository.findById(
      ctx.householdId,
      transactionId,
    );
    if (!tx) {
      throw new NotFoundError("Transaction not found", "TRANSACTION_NOT_FOUND");
    }

    if (!canViewMember(ctx, tx.memberId)) {
      throw new ForbiddenError(
        "You are not permitted to view this transaction",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    assertCategoryAccess(ctx, tx.categoryId);

    return toTransactionDto(tx);
  }
}
