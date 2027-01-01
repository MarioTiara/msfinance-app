import type { PayLoanInstallmentDto } from "@/modules/debt/interface/loan.dto";
import {
  executeDebtPaymentInUow,
  type ExecuteDebtPaymentResult,
} from "@/modules/ledger/application/debt-payment.helper";
import type { LedgerRepository } from "@/modules/ledger/domain/ledger.repository";
import { requireMenuAccess } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";

export type PayLoanInstallmentResponseDto = ExecuteDebtPaymentResult;

export class PayLoanInstallmentUseCase {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  public async execute(
    ctx: TenantContext,
    loanId: string,
    installmentId: string,
    input: PayLoanInstallmentDto,
  ): Promise<PayLoanInstallmentResponseDto> {
    requireMenuAccess(ctx, "debt");

    return this.ledgerRepository.runInTransaction((uow) =>
      executeDebtPaymentInUow(uow, ctx, {
        expectedLoanId: loanId,
        loanInstallmentId: installmentId,
        accountSourceId: input.accountSourceId,
        amount: input.amount,
        date: input.date,
        categoryId: input.categoryId ?? null,
        memberId: input.memberId,
        note: input.note,
      }),
    );
  }
}
