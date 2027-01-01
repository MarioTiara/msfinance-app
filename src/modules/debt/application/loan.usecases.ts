import { isAccountVisibleToMember } from "@/modules/budgeting/domain/account.entity";
import type { CategoryEntity } from "@/modules/budgeting/domain/category.entity";
import type { LoanRepository } from "@/modules/debt/domain/loan.repository";
import {
  buildLoanCreationPlan,
  validateLoanUpdateRules,
} from "@/modules/debt/domain/loan.rules";
import {
  toLoanDetailDto,
  toLoanSummaryDto,
  type CreateLoanDto,
  type ListLoansQueryDto,
  type LoanDetailDto,
  type LoanSummaryDto,
  type UpdateLoanDto,
} from "@/modules/debt/interface/loan.dto";
import {
  assertCategoryAccess,
  getAllowedCategoryIds,
  getVisibleMemberIds,
  isCategoryRestrictedMember,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";

function validateLoanExpenseCategory(
  ctx: TenantContext,
  category: CategoryEntity | null,
  categoryId: string,
): void {
  if (!category) {
    throw new ValidationError(
      `Category "${categoryId}" does not exist in your household`,
      [{ field: "categoryId", message: "Category not found in your household" }],
      "CATEGORY_NOT_FOUND",
    );
  }
  if (category.type !== "EXPENSE") {
    throw new ValidationError(
      "Loan categoryId must reference an EXPENSE category",
      [{ field: "categoryId", message: "Only EXPENSE categories are allowed" }],
      "CATEGORY_TYPE_MISMATCH",
    );
  }
  if (!category.isActive) {
    throw new ValidationError(
      "Archived categories cannot be linked to a loan",
      [{ field: "categoryId", message: "Category is archived" }],
      "CATEGORY_ARCHIVED",
    );
  }

  assertCategoryAccess(ctx, category.id);
}

export class ListLoansUseCase {
  constructor(private readonly loanRepository: LoanRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListLoansQueryDto,
  ): Promise<LoanSummaryDto[]> {
    requireMenuAccess(ctx, "debt");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx);

    const loans = await this.loanRepository.list(ctx.householdId, {
      status: query?.status,
      type: query?.type,
      paymentScheme: query?.paymentScheme,
      accountId: query?.accountId,
      visibleMemberIds,
      allowedCategoryIds: allowedCategoryIds ?? undefined,
    });

    return loans.map(toLoanSummaryDto);
  }
}

export class GetLoanUseCase {
  constructor(private readonly loanRepository: LoanRepository) {}

  public async execute(
    ctx: TenantContext,
    loanId: string,
  ): Promise<LoanDetailDto> {
    requireMenuAccess(ctx, "debt");

    const loan = await this.loanRepository.findByIdWithInstallments(
      ctx.householdId,
      loanId,
    );
    if (!loan) {
      throw new NotFoundError("Loan not found", "LOAN_NOT_FOUND");
    }

    if (loan.accountId !== null && ctx.role !== "OWNER") {
      const account = await this.loanRepository.findAccountById(
        ctx.householdId,
        loan.accountId,
      );
      if (
        account &&
        !isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))
      ) {
        throw new ForbiddenError(
          "You do not have permission to view this credit card loan",
          "ACCOUNT_VISIBILITY_DENIED",
        );
      }
    }

    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, loan.categoryId);
    }

    return toLoanDetailDto(loan);
  }
}

export class CreateLoanUseCase {
  constructor(private readonly loanRepository: LoanRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateLoanDto,
  ): Promise<LoanDetailDto> {
    requireMenuAccess(ctx, "debt");

    const plan = buildLoanCreationPlan({
      type: input.type,
      paymentScheme: input.paymentScheme,
      accountId: input.accountId,
      principalAmount: input.principalAmount,
      totalPayable: input.totalPayable,
      tenorMonth: input.tenorMonth,
      installmentAmount: input.installmentAmount,
      interestRate: input.interestRate,
      dueDay: input.dueDay,
      dueDate: input.dueDate,
      startDate: input.startDate,
    });

    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, input.categoryId);
    }

    return this.loanRepository.runInTransaction(async (uow) => {
      if (input.categoryId !== null) {
        const category = await uow.findCategoryById(
          ctx.householdId,
          input.categoryId,
        );
        validateLoanExpenseCategory(ctx, category, input.categoryId);
      }

      let updatedAvailableLimit: string | null | undefined;

      if (plan.creditCardLimitDeduction !== null && input.accountId !== null) {
        const account = await uow.findAccountById(
          ctx.householdId,
          input.accountId,
        );
        if (!account) {
          throw new ValidationError(
            "Linked credit card account does not exist in your household",
            [
              {
                field: "accountId",
                message: "Credit card account not found in your household",
              },
            ],
            "CREDIT_CARD_ACCOUNT_NOT_FOUND",
          );
        }
        if (!account.isActive) {
          throw new ValidationError(
            "Archived credit card account cannot be used for a new loan",
            [{ field: "accountId", message: "Credit card account is archived" }],
            "ACCOUNT_ARCHIVED",
          );
        }
        if (account.type !== "CREDIT_CARD") {
          throw new ValidationError(
            "Linked account must be of type CREDIT_CARD",
            [
              {
                field: "accountId",
                message: "Account must be a CREDIT_CARD",
              },
            ],
            "ACCOUNT_NOT_CREDIT_CARD",
          );
        }
        if (
          !isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))
        ) {
          throw new ForbiddenError(
            "You do not have permission to use this credit card account",
            "ACCOUNT_VISIBILITY_DENIED",
          );
        }
        if (
          account.availableLimit === null ||
          account.availableLimit.lessThan(plan.creditCardLimitDeduction)
        ) {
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

        const updatedAccount = await uow.deductCreditCardAvailableLimit(
          ctx.householdId,
          account.id,
          plan.creditCardLimitDeduction,
        );
        updatedAvailableLimit =
          updatedAccount.availableLimit?.toDecimalString() ?? null;
      }

      const created = await uow.createLoanWithInstallments(ctx.householdId, {
        accountId: input.accountId,
        categoryId: input.categoryId,
        name: input.name.trim(),
        type: plan.type,
        paymentScheme: plan.paymentScheme,
        principalAmount: plan.principalAmount,
        totalPayable: plan.totalPayable,
        remainingPrincipal: plan.remainingPrincipal,
        tenorMonth: plan.tenorMonth,
        installmentAmount: plan.installmentAmount,
        interestRate: plan.interestRate,
        dueDay: plan.dueDay,
        startDate: plan.startDate,
        installments: plan.installments,
      });

      return toLoanDetailDto(created, {
        accountAvailableLimit: updatedAvailableLimit,
      });
    });
  }
}

export class UpdateLoanUseCase {
  constructor(private readonly loanRepository: LoanRepository) {}

  public async execute(
    ctx: TenantContext,
    loanId: string,
    input: UpdateLoanDto,
  ): Promise<LoanDetailDto> {
    requireMenuAccess(ctx, "debt");

    const existing = await this.loanRepository.findByIdWithInstallments(
      ctx.householdId,
      loanId,
    );
    if (!existing) {
      throw new NotFoundError("Loan not found", "LOAN_NOT_FOUND");
    }

    if (existing.accountId !== null && ctx.role !== "OWNER") {
      const account = await this.loanRepository.findAccountById(
        ctx.householdId,
        existing.accountId,
      );
      if (
        account &&
        !isAccountVisibleToMember(account, ctx.role, getVisibleMemberIds(ctx))
      ) {
        throw new ForbiddenError(
          "You do not have permission to modify this credit card loan",
          "ACCOUNT_VISIBILITY_DENIED",
        );
      }
    }

    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, existing.categoryId);
      if (input.categoryId !== undefined) {
        assertCategoryAccess(ctx, input.categoryId);
      }
    }

    if (input.categoryId !== undefined && input.categoryId !== null) {
      const category = await this.loanRepository.findCategoryById(
        ctx.householdId,
        input.categoryId,
      );
      validateLoanExpenseCategory(ctx, category, input.categoryId);
    }

    const validated = validateLoanUpdateRules({
      existing,
      dueDay: input.dueDay,
      interestRate: input.interestRate,
      status: input.status,
    });

    const updated = await this.loanRepository.update(ctx.householdId, loanId, {
      name: input.name?.trim(),
      categoryId: input.categoryId,
      dueDay: input.dueDay,
      interestRate: validated.interestRate,
      status: input.status,
    });

    if (!updated) {
      throw new NotFoundError("Loan not found", "LOAN_NOT_FOUND");
    }

    return toLoanDetailDto(updated);
  }
}
