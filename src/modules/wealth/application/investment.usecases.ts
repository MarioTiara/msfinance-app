import { isAccountVisibleToMember } from "@/modules/budgeting/domain/account.entity";
import { formatPeriodYm } from "@/modules/ledger/domain/transaction.entity";
import {
  computeTransactionBalanceDeltas,
  invertBalanceDeltas,
} from "@/modules/ledger/domain/transaction.rules";
import {
  toBalanceDeltaDto,
  toTransactionDto,
} from "@/modules/ledger/interface/transaction.dto";
import { computeInvestmentTargetDelta } from "@/modules/wealth/domain/financial-target.rules";
import type { InvestmentRepository } from "@/modules/wealth/domain/investment.repository";
import {
  assertSafeToDeleteInvestment,
  assertSufficientUnitsForSell,
  computeInvestmentPortfolio,
  computeInvestmentTrade,
  computeNetHeldUnits,
} from "@/modules/wealth/domain/investment.rules";
import {
  toInvestmentPortfolioDto,
  toInvestmentRecordDto,
  type CreateInvestmentDto,
  type CreateInvestmentResponseDto,
  type DeleteInvestmentResponseDto,
  type InvestmentRecordDto,
  type ListInvestmentsQueryDto,
  type ListInvestmentsResponseDto,
} from "@/modules/wealth/interface/investment.dto";
import {
  canViewMember,
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

export class ListInvestmentsUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListInvestmentsQueryDto,
  ): Promise<ListInvestmentsResponseDto> {
    requireMenuAccess(ctx, "wealth");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);

    const [filteredInvestments, portfolioSourceInvestments, marketValues] =
      await Promise.all([
        this.investmentRepository.list(ctx.householdId, {
          instrumentType: query?.instrumentType,
          tickerOrName: query?.tickerOrName,
          action: query?.action,
          financialTargetId: query?.financialTargetId,
          visibleMemberIds,
        }),
        // Portfolio holdings always consider both BUY and SELL to compute accurate net units
        this.investmentRepository.list(ctx.householdId, {
          instrumentType: query?.instrumentType,
          tickerOrName: query?.tickerOrName,
          financialTargetId: query?.financialTargetId,
          visibleMemberIds,
        }),
        this.investmentRepository.listMarketValues(ctx.householdId, {
          instrumentType: query?.instrumentType,
          tickerOrName: query?.tickerOrName,
        }),
      ]);

    const portfolio = computeInvestmentPortfolio(
      portfolioSourceInvestments,
      marketValues,
    );

    return {
      investments: filteredInvestments.map(toInvestmentRecordDto),
      portfolio: toInvestmentPortfolioDto(portfolio),
    };
  }
}

export class GetInvestmentUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    investmentId: string,
  ): Promise<InvestmentRecordDto> {
    requireMenuAccess(ctx, "wealth");

    const investment = await this.investmentRepository.findById(
      ctx.householdId,
      investmentId,
    );
    if (!investment) {
      throw new NotFoundError("Investment not found", "INVESTMENT_NOT_FOUND");
    }

    if (!canViewMember(ctx, investment.memberId)) {
      throw new ForbiddenError(
        "You are not permitted to view this investment",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    return toInvestmentRecordDto(investment);
  }
}

export class RecordInvestmentUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateInvestmentDto,
  ): Promise<CreateInvestmentResponseDto> {
    requireMenuAccess(ctx, "wealth");

    const trade = computeInvestmentTrade({
      instrumentType: input.instrumentType,
      tickerOrName: input.tickerOrName,
      action: input.action,
      units: input.units,
      unitPrice: input.unitPrice,
      fee: input.fee,
      accountSourceId: input.accountSourceId,
      accountDestId: input.accountDestId,
    });

    return this.investmentRepository.runInTransaction(async (uow) => {
      // 1. Resolve attributed member
      let targetMemberId = ctx.memberId;
      if (input.memberId !== undefined && input.memberId !== ctx.memberId) {
        if (ctx.role !== "OWNER") {
          throw new ForbiddenError(
            "Members can only record investments for themselves",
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

      // 2. Validate wallet account (existence, active, household scope, visibility)
      const targetAccountId =
        trade.action === "BUY" ? input.accountSourceId : input.accountDestId;
      if (!targetAccountId) {
        throw new ValidationError(
          trade.action === "BUY"
            ? "BUY investments require accountSourceId"
            : "SELL investments require accountDestId",
        );
      }

      const account = await uow.findAccountById(
        ctx.householdId,
        targetAccountId,
      );
      if (!account) {
        throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
      }
      if (!account.isActive) {
        throw new ValidationError(
          `Account "${account.name}" is archived and cannot be used for investments`,
          [
            {
              field:
                trade.action === "BUY" ? "accountSourceId" : "accountDestId",
              message: "Account is archived",
            },
          ],
          "ACCOUNT_ARCHIVED",
        );
      }
      if (
        !isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))
      ) {
        throw new ForbiddenError(
          "You do not have permission to use this personal account",
          "ACCOUNT_VISIBILITY_DENIED",
        );
      }

      // 3. Validate optional financialTargetId belongs to household & is not archived
      if (input.financialTargetId !== null) {
        await uow.requireActiveFinancialTarget(
          ctx.householdId,
          input.financialTargetId,
        );
      }

      // 4. For SELL, verify household holds enough units
      if (trade.action === "SELL") {
        const existingRecords = await uow.listInstrumentInvestments(
          ctx.householdId,
          trade.instrumentType,
          trade.tickerOrName,
        );
        const currentlyHeld = computeNetHeldUnits(existingRecords);
        assertSufficientUnitsForSell(currentlyHeld, trade.scaledUnits);
      }

      // 5. Create Transaction + Investment atomically and update wallet balance
      const periodYm = formatPeriodYm(input.date);
      const resolvedNote =
        input.note ??
        `${trade.action} ${trade.tickerOrName} (${trade.formattedUnits} ${
          trade.instrumentType === "STOCK" ? "lots" : "units"
        } @ ${trade.unitPrice.toDecimalString()})`;

      const { investment, transaction } =
        await uow.createInvestmentWithTransaction(ctx.householdId, {
          memberId: targetMemberId,
          date: input.date,
          periodYm,
          accountSourceId: trade.action === "BUY" ? account.id : null,
          accountDestId: trade.action === "SELL" ? account.id : null,
          financialTargetId: input.financialTargetId,
          note: resolvedNote,
          createdBy: ctx.memberId,
          instrumentType: trade.instrumentType,
          tickerOrName: trade.tickerOrName,
          action: trade.action,
          units: trade.formattedUnits,
          unitPrice: trade.unitPrice,
          fee: trade.fee,
          totalAmount: trade.totalAmount,
        });

      const deltas = computeTransactionBalanceDeltas(transaction);
      await uow.applyAccountBalanceDeltas(ctx.householdId, deltas);

      if (input.financialTargetId !== null) {
        await uow.applyFinancialTargetDeltas(ctx.householdId, [
          {
            financialTargetId: input.financialTargetId,
            delta: computeInvestmentTargetDelta(trade.action, trade.totalAmount),
          },
        ]);
      }

      return {
        investment: toInvestmentRecordDto(investment),
        transaction: toTransactionDto(transaction),
        balanceDeltas: deltas.map(toBalanceDeltaDto),
      };
    });
  }
}

export class DeleteInvestmentUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    investmentId: string,
  ): Promise<DeleteInvestmentResponseDto> {
    requireMenuAccess(ctx, "wealth");

    return this.investmentRepository.runInTransaction(async (uow) => {
      const existing = await uow.findInvestmentById(
        ctx.householdId,
        investmentId,
      );
      if (!existing) {
        throw new NotFoundError("Investment not found", "INVESTMENT_NOT_FOUND");
      }

      if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only delete your own investments",
          "OWNER_REQUIRED",
        );
      }

      const instrumentRecords = await uow.listInstrumentInvestments(
        ctx.householdId,
        existing.instrumentType,
        existing.tickerOrName,
      );
      const currentlyHeld = computeNetHeldUnits(instrumentRecords);
      assertSafeToDeleteInvestment(currentlyHeld, existing);

      const rollbackDeltas = invertBalanceDeltas(
        computeTransactionBalanceDeltas({
          type: "INVEST",
          amount: existing.totalAmount,
          accountSourceId: existing.accountSourceId,
          accountDestId: existing.accountDestId,
        }),
      );

      await uow.applyAccountBalanceDeltas(ctx.householdId, rollbackDeltas);

      if (existing.financialTargetId !== null) {
        await uow.applyFinancialTargetDeltas(ctx.householdId, [
          {
            financialTargetId: existing.financialTargetId,
            delta: computeInvestmentTargetDelta(
              existing.action,
              existing.totalAmount,
            ).negate(),
          },
        ]);
      }

      const deleted = await uow.deleteTransactionCascade(
        ctx.householdId,
        existing.transactionId,
      );
      if (!deleted) {
        throw new NotFoundError("Investment not found", "INVESTMENT_NOT_FOUND");
      }

      return {
        deleted: true,
        id: existing.id,
        transactionId: existing.transactionId,
        reversedDeltas: rollbackDeltas.map(toBalanceDeltaDto),
      };
    });
  }
}
