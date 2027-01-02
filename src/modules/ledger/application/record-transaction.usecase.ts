import { dispatchBudgetAlertEmails } from "@/modules/analytics/application/notification.usecases";
import type { EmailSender } from "@/modules/analytics/domain/email-sender.port";
import type { CreatedBudgetAlertDispatch } from "@/modules/analytics/domain/notification.entity";
import type { LedgerRepository } from "@/modules/ledger/domain/ledger.repository";
import {
  formatPeriodYm,
  type AccountBalanceDelta,
  type TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import {
  computeAdjustmentDelta,
  computeTransactionBalanceDeltas,
  mergeBalanceDeltas,
  validateCoreTransactionRules,
} from "@/modules/ledger/domain/transaction.rules";
import {
  toTransactionDto,
  type CreateTransactionDto,
  type RecordTransactionResponseDto,
} from "@/modules/ledger/interface/transaction.dto";
import {
  assertCategoryAccess,
  isCategoryRestrictedMember,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";
import {
  createQuickAddCategory,
  requireUsableAccount,
  requireValidCategoryForType,
} from "./ledger-validation.helper";
import { executeDebtPaymentInUow } from "./debt-payment.helper";

export class RecordTransactionUseCase {
  constructor(
    private readonly ledgerRepository: LedgerRepository,
    private readonly emailSender?: EmailSender,
  ) {}

  public async execute(
    ctx: TenantContext,
    input: CreateTransactionDto,
  ): Promise<RecordTransactionResponseDto> {
    requireMenuAccess(ctx, "transactions");

    if (input.type === "DEBT_PAYMENT") {
      requireMenuAccess(ctx, "debt");

      if (!input.loanInstallmentId) {
        throw new ValidationError(
          "loanInstallmentId is required for DEBT_PAYMENT",
          [{ field: "loanInstallmentId", message: "Required for DEBT_PAYMENT" }],
        );
      }
      if (!input.accountSourceId) {
        throw new ValidationError(
          "accountSourceId is required for DEBT_PAYMENT",
          [{ field: "accountSourceId", message: "Required for DEBT_PAYMENT" }],
        );
      }

      const loanInstallmentId = input.loanInstallmentId;
      const accountSourceId = input.accountSourceId;

      const { response, budgetAlerts } =
        await this.ledgerRepository.runInTransaction(async (uow) => {
          const debtResult = await executeDebtPaymentInUow(uow, ctx, {
            loanInstallmentId,
            accountSourceId,
            amount: input.amount ?? null,
            date: input.date,
            categoryId: input.categoryId,
            memberId: input.memberId,
            note: input.note,
          });

          return {
            response: {
              transaction: debtResult.transaction,
              companionTransactions: [],
              createdCategoryId: null,
              debtPayment: {
                loan: debtResult.loan,
                installment: debtResult.installment,
              },
            },
            budgetAlerts: debtResult.budgetAlerts ?? [],
          };
        });

      await dispatchBudgetAlertEmails(this.emailSender, budgetAlerts);
      return response;
    }

    const coreType = input.type;

    const { response, budgetAlerts } =
      await this.ledgerRepository.runInTransaction(async (uow) => {
      // 1. Resolve attributed member
      let targetMemberId = ctx.memberId;
      if (input.memberId !== undefined && input.memberId !== ctx.memberId) {
        if (ctx.role !== "OWNER") {
          throw new ForbiddenError(
            "Members can only record transactions for themselves",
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

      // 2. Validate referenced accounts (existence, active, household scope, visibility)
      const sourceAccount = input.accountSourceId
        ? await requireUsableAccount(uow, ctx, input.accountSourceId)
        : null;
      const destAccount = input.accountDestId
        ? await requireUsableAccount(uow, ctx, input.accountDestId)
        : null;

      // 3. Resolve exact Money amount (compute reconciliation delta for ADJUSTMENT)
      let resolvedAmount: Money;
      if (input.type === "ADJUSTMENT") {
        if (!destAccount) {
          throw new ValidationError(
            "ADJUSTMENT transactions require accountDestId",
            [{ field: "accountDestId", message: "Required for ADJUSTMENT" }],
          );
        }
        resolvedAmount =
          input.actualBalance !== undefined
            ? computeAdjustmentDelta(destAccount.balance, input.actualBalance)
            : (input.amount ?? Money.zero());
      } else {
        resolvedAmount = input.amount ?? Money.zero();
      }

      // 4. Enforce pure domain rules for the transaction type
      validateCoreTransactionRules({
        type: coreType,
        amount: resolvedAmount,
        accountSourceId: sourceAccount?.id ?? null,
        accountDestId: destAccount?.id ?? null,
        adminFee: input.adminFee,
        isReimbursable: input.isReimbursable,
        isSplit: input.isSplit,
      });

      // 5. Resolve category or execute inline quick-add category atomically
      let resolvedCategoryId: string | null = input.categoryId;
      let createdCategoryId: string | null = null;

      if (isCategoryRestrictedMember(ctx)) {
        if (input.quickAddCategory) {
          throw new ForbiddenError(
            "Category-restricted members cannot create new categories",
            "CATEGORY_ACCESS_DENIED",
          );
        }
        assertCategoryAccess(ctx, resolvedCategoryId);
      }

      if (input.quickAddCategory) {
        const createdCategory = await createQuickAddCategory(
          uow,
          ctx.householdId,
          coreType,
          input.quickAddCategory,
        );
        resolvedCategoryId = createdCategory.id;
        createdCategoryId = createdCategory.id;
      } else if (resolvedCategoryId !== null) {
        if (coreType === "TRANSFER" || coreType === "ADJUSTMENT") {
          throw new ValidationError(
            `${coreType} transactions cannot be assigned a budget category`,
            [
              {
                field: "categoryId",
                message: `Must be null for ${coreType}`,
              },
            ],
          );
        }

        const expectedCategoryType =
          coreType === "INCOME" ? "INCOME" : "EXPENSE";
        await requireValidCategoryForType(
          uow,
          ctx.householdId,
          resolvedCategoryId,
          expectedCategoryType,
        );
      }

      const periodYm = formatPeriodYm(input.date);
      const resolvedFinancialTargetId = input.financialTargetId ?? null;
      const rawEventBudgetId = input.eventBudgetId ?? null;
      const rawEventBudgetItemId = input.eventBudgetItemId ?? null;

      if (resolvedFinancialTargetId !== null) {
        if (coreType !== "SAVING") {
          throw new ValidationError(
            "financialTargetId is only supported for SAVING transactions",
            [
              {
                field: "financialTargetId",
                message: "Only supported when type is SAVING",
              },
            ],
          );
        }
        await uow.requireActiveFinancialTarget(
          ctx.householdId,
          resolvedFinancialTargetId,
        );
      }

      if (
        (rawEventBudgetId !== null || rawEventBudgetItemId !== null) &&
        coreType !== "EXPENSE"
      ) {
        throw new ValidationError(
          "eventBudgetId and eventBudgetItemId are only supported for EXPENSE transactions",
          [
            {
              field: "eventBudgetId",
              message: "Only supported when type is EXPENSE",
            },
          ],
        );
      }

      const resolvedEventLink =
        coreType === "EXPENSE" &&
        (rawEventBudgetId !== null || rawEventBudgetItemId !== null)
          ? await uow.resolveAndValidateEventBudgetLink(
              ctx.householdId,
              rawEventBudgetId,
              rawEventBudgetItemId,
            )
          : { eventBudgetId: null, eventBudgetItemId: null };

      // 6. Create primary transaction record
      const mainTx = await uow.createTransaction(ctx.householdId, {
        memberId: targetMemberId,
        date: input.date,
        periodYm,
        type: coreType,
        amount: resolvedAmount,
        categoryId: resolvedCategoryId,
        accountSourceId: sourceAccount?.id ?? null,
        accountDestId: destAccount?.id ?? null,
        financialTargetId: resolvedFinancialTargetId,
        eventBudgetId: resolvedEventLink.eventBudgetId,
        eventBudgetItemId: resolvedEventLink.eventBudgetItemId,
        isReimbursable: input.isReimbursable,
        isSplit: input.isSplit,
        note: input.note,
        createdBy: ctx.memberId,
      });

      const allDeltas: AccountBalanceDelta[] =
        computeTransactionBalanceDeltas(mainTx);
      const companionTransactions: TransactionEntity[] = [];

      // 7. External SAVING -> auto-record companion INCOME (accountDestId = null to avoid double balance credit)
      if (input.type === "SAVING" && sourceAccount === null) {
        let incomeCatId: string | null = null;
        if (input.incomeCategoryId) {
          const incomeCat = await requireValidCategoryForType(
            uow,
            ctx.householdId,
            input.incomeCategoryId,
            "INCOME",
          );
          incomeCatId = incomeCat.id;
        }

        const autoIncomeTx = await uow.createTransaction(ctx.householdId, {
          memberId: targetMemberId,
          date: input.date,
          periodYm,
          type: "INCOME",
          amount: resolvedAmount,
          categoryId: incomeCatId,
          accountSourceId: null,
          accountDestId: null,
          isReimbursable: false,
          isSplit: false,
          note: input.note
            ? `[Auto] External saving income: ${input.note}`
            : "[Auto] External saving income",
          createdBy: ctx.memberId,
        });
        companionTransactions.push(autoIncomeTx);
      }

      // 8. TRANSFER with adminFee > 0 -> atomically log separate EXPENSE for the fee from accountSource
      if (
        input.type === "TRANSFER" &&
        input.adminFee !== null &&
        input.adminFee.isPositive() &&
        sourceAccount !== null
      ) {
        let feeCatId: string | null = null;
        if (input.adminFeeCategoryId) {
          const feeCat = await requireValidCategoryForType(
            uow,
            ctx.householdId,
            input.adminFeeCategoryId,
            "EXPENSE",
          );
          feeCatId = feeCat.id;
        }

        const feeExpenseTx = await uow.createTransaction(ctx.householdId, {
          memberId: targetMemberId,
          date: input.date,
          periodYm,
          type: "EXPENSE",
          amount: input.adminFee,
          categoryId: feeCatId,
          accountSourceId: sourceAccount.id,
          accountDestId: null,
          isReimbursable: false,
          isSplit: false,
          note: input.note
            ? `Transfer admin fee: ${input.note}`
            : "Transfer admin fee",
          createdBy: ctx.memberId,
        });
        companionTransactions.push(feeExpenseTx);
        allDeltas.push(...computeTransactionBalanceDeltas(feeExpenseTx));
      }

      // 9. Apply atomic merged account balance updates
      const mergedDeltas = mergeBalanceDeltas(allDeltas);
      await uow.applyAccountBalanceDeltas(ctx.householdId, mergedDeltas);

      // 9b. Auto-update linked FinancialTarget progress on SAVING
      if (coreType === "SAVING" && resolvedFinancialTargetId !== null) {
        await uow.applyFinancialTargetDeltas(ctx.householdId, [
          {
            financialTargetId: resolvedFinancialTargetId,
            delta: resolvedAmount,
          },
        ]);
      }

      // 10. Trigger zero-friction Auto-Carryover & evaluate Over-Budget alerts
      // when a REGULAR monthly expense hits a month (Event RAB expenses are isolated).
      const expenseAlertCategoryIds = new Set<string>();
      if (coreType === "EXPENSE" && resolvedEventLink.eventBudgetId === null) {
        if (mainTx.categoryId !== null) {
          expenseAlertCategoryIds.add(mainTx.categoryId);
        }
      }
      for (const comp of companionTransactions) {
        if (
          comp.type === "EXPENSE" &&
          comp.eventBudgetId === null &&
          comp.categoryId !== null
        ) {
          expenseAlertCategoryIds.add(comp.categoryId);
        }
      }

      const hasRegularExpenseImpact =
        (coreType === "EXPENSE" && resolvedEventLink.eventBudgetId === null) ||
        companionTransactions.some(
          (tx) => tx.type === "EXPENSE" && tx.eventBudgetId === null,
        );
      const createdAlerts: CreatedBudgetAlertDispatch[] = [];
      if (hasRegularExpenseImpact) {
        await uow.ensureMonthlyBudgetForPeriod(ctx.householdId, periodYm);
        if (uow.evaluateBudgetThresholdAlerts) {
          for (const categoryId of expenseAlertCategoryIds) {
            const alerts = await uow.evaluateBudgetThresholdAlerts(
              ctx.householdId,
              periodYm,
              categoryId,
            );
            createdAlerts.push(...alerts);
          }
        }
      }

      return {
        response: {
          transaction: toTransactionDto(mainTx),
          companionTransactions: companionTransactions.map(toTransactionDto),
          createdCategoryId,
        },
        budgetAlerts: createdAlerts,
      };
    });

    await dispatchBudgetAlertEmails(this.emailSender, budgetAlerts);
    return response;
  }
}
