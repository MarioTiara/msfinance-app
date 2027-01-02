import type {
  RecurringRuleEntity,
  RecurringTransactionType,
} from "@/modules/analytics/domain/recurring.entity";
import type {
  RecurringExecutionUnitOfWork,
  RecurringRuleRepository,
} from "@/modules/analytics/domain/recurring.repository";
import {
  advanceNextRunDate,
  buildRecurringOccurrenceKey,
  buildRecurringTransactionNote,
  validateRecurringRuleInput,
} from "@/modules/analytics/domain/recurring.rules";
import {
  toConfirmRecurringRuleDto,
  toRecurringRuleDto,
  type ConfirmRecurringRuleDto,
  type ConfirmRecurringRuleResponseDto,
  type CreateRecurringRuleDto,
  type ListRecurringRulesQueryDto,
  type RecurringRuleDto,
  type UpdateRecurringRuleDto,
} from "@/modules/analytics/interface/recurring.dto";
import { isAccountVisibleToMember } from "@/modules/budgeting/domain/account.entity";
import type { CategoryType } from "@/modules/budgeting/domain/category.entity";
import {
  formatPeriodYm,
  type AccountBalanceDelta,
  type TransactionEntity,
} from "@/modules/ledger/domain/transaction.entity";
import {
  computeTransactionBalanceDeltas,
  mergeBalanceDeltas,
} from "@/modules/ledger/domain/transaction.rules";
import {
  assertCategoryAccess,
  canViewMember,
  getAllowedCategoryIds,
  getVisibleMemberIds,
  isCategoryRestrictedMember,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";
import type { Money } from "@/shared/domain/money";

async function validateReferencedAccountsAndCategory(
  repository: Pick<
    RecurringRuleRepository,
    "findAccountById" | "findCategoryById"
  >,
  ctx: TenantContext,
  input: {
    type: RecurringTransactionType;
    categoryId: string | null;
    accountSourceId: string | null;
    accountDestId: string | null;
  },
): Promise<void> {
  const visibleIds = getVisibleMemberIds(ctx);

  for (const [field, accountId] of [
    ["accountSourceId", input.accountSourceId],
    ["accountDestId", input.accountDestId],
  ] as const) {
    if (!accountId) continue;
    const account = await repository.findAccountById(
      ctx.householdId,
      accountId,
    );
    if (!account) {
      throw new NotFoundError("Account not found", "ACCOUNT_NOT_FOUND");
    }
    if (!account.isActive) {
      throw new ValidationError(
        `Account "${account.name}" is archived and cannot be used in recurring rules`,
        [{ field, message: "Account is archived" }],
        "ACCOUNT_ARCHIVED",
      );
    }
    if (!isAccountVisibleToMember(account, ctx.role, visibleIds)) {
      throw new ForbiddenError(
        "You do not have permission to use this personal account",
        "ACCOUNT_VISIBILITY_DENIED",
      );
    }
  }

  if (isCategoryRestrictedMember(ctx)) {
    assertCategoryAccess(ctx, input.categoryId);
  }

  if (input.categoryId !== null) {
    const category = await repository.findCategoryById(
      ctx.householdId,
      input.categoryId,
    );
    if (!category) {
      throw new NotFoundError("Category not found", "CATEGORY_NOT_FOUND");
    }
    if (!category.isActive) {
      throw new ValidationError(
        `Category "${category.name}" is archived and cannot be used in recurring rules`,
        [{ field: "categoryId", message: "Category is archived" }],
        "CATEGORY_ARCHIVED",
      );
    }
    const expectedCategoryType: CategoryType =
      input.type === "INCOME" ? "INCOME" : "EXPENSE";
    if (category.type !== expectedCategoryType) {
      throw new ValidationError(
        `Category "${category.name}" must be of type ${expectedCategoryType}`,
        [{ field: "categoryId", message: `Expected ${expectedCategoryType} category` }],
        "CATEGORY_TYPE_MISMATCH",
      );
    }
  }
}

/**
 * Shared atomic ledger posting helper used by BOTH automated cron execution
 * (`autoPost: true`) and manual confirmation (`autoPost: false`).
 */
export async function postRecurringTransactionInUow(
  uow: RecurringExecutionUnitOfWork,
  rule: RecurringRuleEntity,
  options: {
    actorMemberId: string;
    txDate: Date;
    amount?: Money;
    note?: string | null;
  },
): Promise<{
  transaction: TransactionEntity;
  companionTransactions: TransactionEntity[];
}> {
  const effectiveAmount = options.amount ?? rule.amount;
  if (!effectiveAmount.isPositive()) {
    throw new ValidationError("Recurring execution amount must be greater than 0", [
      { field: "amount", message: "Must be greater than 0" },
    ]);
  }

  // Re-validate accounts are still active inside the transaction
  if (rule.accountSourceId) {
    const source = await uow.findAccountById(
      rule.householdId,
      rule.accountSourceId,
    );
    if (!source || !source.isActive) {
      throw new ValidationError(
        "Source account is missing or archived",
        [{ field: "accountSourceId", message: "Source account unavailable" }],
        "ACCOUNT_ARCHIVED",
      );
    }
  }

  if (rule.accountDestId) {
    const dest = await uow.findAccountById(
      rule.householdId,
      rule.accountDestId,
    );
    if (!dest || !dest.isActive) {
      throw new ValidationError(
        "Destination account is missing or archived",
        [{ field: "accountDestId", message: "Destination account unavailable" }],
        "ACCOUNT_ARCHIVED",
      );
    }
  }

  const periodYm = formatPeriodYm(options.txDate);
  const note =
    options.note !== undefined
      ? options.note
      : buildRecurringTransactionNote(rule.name, rule.note);

  const mainTx = await uow.createTransaction(rule.householdId, {
    memberId: rule.memberId,
    date: options.txDate,
    periodYm,
    type: rule.type,
    amount: effectiveAmount,
    categoryId: rule.categoryId,
    accountSourceId: rule.accountSourceId,
    accountDestId: rule.accountDestId,
    note,
    createdBy: options.actorMemberId,
  });

  const allDeltas: AccountBalanceDelta[] =
    computeTransactionBalanceDeltas(mainTx);
  const companionTransactions: TransactionEntity[] = [];

  // External SAVING (accountSourceId === null) -> auto-record companion INCOME
  if (rule.type === "SAVING" && rule.accountSourceId === null) {
    const autoIncome = await uow.createTransaction(rule.householdId, {
      memberId: rule.memberId,
      date: options.txDate,
      periodYm,
      type: "INCOME",
      amount: effectiveAmount,
      categoryId: null,
      accountSourceId: null,
      accountDestId: null,
      note: `[Auto] External recurring saving income: ${rule.name}`,
      createdBy: options.actorMemberId,
    });
    companionTransactions.push(autoIncome);
  }

  const mergedDeltas = mergeBalanceDeltas(allDeltas);
  await uow.applyAccountBalanceDeltas(rule.householdId, mergedDeltas);

  if (rule.type === "EXPENSE") {
    await uow.ensureMonthlyBudgetForPeriod(rule.householdId, periodYm);
    if (rule.categoryId !== null && uow.evaluateBudgetThresholdAlerts) {
      await uow.evaluateBudgetThresholdAlerts(
        rule.householdId,
        periodYm,
        rule.categoryId,
      );
    }
  }

  return {
    transaction: mainTx,
    companionTransactions,
  };
}

export class ListRecurringRulesUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: Partial<ListRecurringRulesQueryDto>,
  ): Promise<RecurringRuleDto[]> {
    requireMenuAccess(ctx, "transactions");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);
    const allowedCategoryIds = getAllowedCategoryIds(ctx) ?? undefined;

    const rules = await this.repository.list(ctx.householdId, {
      isActive: query?.isActive,
      frequency: query?.frequency,
      type: query?.type,
      autoPost: query?.autoPost,
      dueBefore: query?.dueOnly ? new Date() : undefined,
      visibleMemberIds,
      allowedCategoryIds,
    });

    return rules.map(toRecurringRuleDto);
  }
}

export class GetRecurringRuleUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    ruleId: string,
  ): Promise<RecurringRuleDto> {
    requireMenuAccess(ctx, "transactions");

    const rule = await this.repository.findById(ctx.householdId, ruleId);
    if (!rule) {
      throw new NotFoundError(
        "Recurring rule not found",
        "RECURRING_RULE_NOT_FOUND",
      );
    }

    if (!canViewMember(ctx, rule.memberId)) {
      throw new ForbiddenError(
        "You do not have permission to view this recurring rule",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, rule.categoryId);
    }

    return toRecurringRuleDto(rule);
  }
}

export class CreateRecurringRuleUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateRecurringRuleDto,
  ): Promise<RecurringRuleDto> {
    requireMenuAccess(ctx, "transactions");

    let targetMemberId = ctx.memberId;
    if (input.memberId !== undefined && input.memberId !== ctx.memberId) {
      if (ctx.role !== "OWNER") {
        throw new ForbiddenError(
          "Members can only create recurring rules for themselves",
          "OWNER_REQUIRED",
        );
      }
      const memberExists = await this.repository.memberExistsInHousehold(
        ctx.householdId,
        input.memberId,
      );
      if (!memberExists) {
        throw new ValidationError(
          "memberId must belong to your household",
          [{ field: "memberId", message: "Member not found in household" }],
          "INVALID_MEMBER",
        );
      }
      targetMemberId = input.memberId;
    }

    validateRecurringRuleInput({
      name: input.name,
      type: input.type,
      amount: input.amount,
      categoryId: input.categoryId,
      accountSourceId: input.accountSourceId,
      accountDestId: input.accountDestId,
      frequency: input.frequency,
      nextRunDate: input.nextRunDate,
    });

    await validateReferencedAccountsAndCategory(this.repository, ctx, {
      type: input.type,
      categoryId: input.categoryId,
      accountSourceId: input.accountSourceId,
      accountDestId: input.accountDestId,
    });

    const created = await this.repository.create(ctx.householdId, {
      memberId: targetMemberId,
      name: input.name.trim(),
      type: input.type,
      amount: input.amount,
      categoryId: input.categoryId,
      accountSourceId: input.accountSourceId,
      accountDestId: input.accountDestId,
      frequency: input.frequency,
      nextRunDate: input.nextRunDate,
      autoPost: input.autoPost,
      isActive: input.isActive,
      note: input.note,
    });

    return toRecurringRuleDto(created);
  }
}

export class UpdateRecurringRuleUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    ruleId: string,
    input: UpdateRecurringRuleDto,
  ): Promise<RecurringRuleDto> {
    requireMenuAccess(ctx, "transactions");

    const existing = await this.repository.findById(ctx.householdId, ruleId);
    if (!existing) {
      throw new NotFoundError(
        "Recurring rule not found",
        "RECURRING_RULE_NOT_FOUND",
      );
    }

    if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
      throw new ForbiddenError(
        "You can only modify your own recurring rules",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    if (isCategoryRestrictedMember(ctx)) {
      assertCategoryAccess(ctx, existing.categoryId);
    }

    const merged = {
      name: input.name !== undefined ? input.name.trim() : existing.name,
      type: input.type ?? existing.type,
      amount: input.amount ?? existing.amount,
      categoryId:
        input.categoryId !== undefined ? input.categoryId : existing.categoryId,
      accountSourceId:
        input.accountSourceId !== undefined
          ? input.accountSourceId
          : existing.accountSourceId,
      accountDestId:
        input.accountDestId !== undefined
          ? input.accountDestId
          : existing.accountDestId,
      frequency: input.frequency ?? existing.frequency,
      nextRunDate: input.nextRunDate ?? existing.nextRunDate,
    };

    validateRecurringRuleInput(merged);

    await validateReferencedAccountsAndCategory(this.repository, ctx, {
      type: merged.type,
      categoryId: merged.categoryId,
      accountSourceId: merged.accountSourceId,
      accountDestId: merged.accountDestId,
    });

    const updated = await this.repository.update(ctx.householdId, ruleId, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.categoryId !== undefined
        ? { categoryId: input.categoryId }
        : {}),
      ...(input.accountSourceId !== undefined
        ? { accountSourceId: input.accountSourceId }
        : {}),
      ...(input.accountDestId !== undefined
        ? { accountDestId: input.accountDestId }
        : {}),
      ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
      ...(input.nextRunDate !== undefined
        ? { nextRunDate: input.nextRunDate }
        : {}),
      ...(input.autoPost !== undefined ? { autoPost: input.autoPost } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    });

    if (!updated) {
      throw new NotFoundError(
        "Recurring rule not found",
        "RECURRING_RULE_NOT_FOUND",
      );
    }

    return toRecurringRuleDto(updated);
  }
}

export class DeleteRecurringRuleUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    ruleId: string,
  ): Promise<{ deleted: true; id: string }> {
    requireMenuAccess(ctx, "transactions");

    const existing = await this.repository.findById(ctx.householdId, ruleId);
    if (!existing) {
      throw new NotFoundError(
        "Recurring rule not found",
        "RECURRING_RULE_NOT_FOUND",
      );
    }

    if (ctx.role !== "OWNER" && existing.memberId !== ctx.memberId) {
      throw new ForbiddenError(
        "You can only delete your own recurring rules",
        "MEMBER_VISIBILITY_DENIED",
      );
    }

    const deleted = await this.repository.delete(ctx.householdId, ruleId);
    if (!deleted) {
      throw new NotFoundError(
        "Recurring rule not found",
        "RECURRING_RULE_NOT_FOUND",
      );
    }

    return { deleted: true, id: ruleId };
  }
}

/**
 * Confirms and atomically executes a scheduled recurring rule (primarily for
 * `autoPost = false` confirm-first rules), advancing `nextRunDate` and posting
 * the ledger transaction inside a single ACID transaction.
 */
export class ConfirmRecurringRuleUseCase {
  constructor(private readonly repository: RecurringRuleRepository) {}

  public async execute(
    ctx: TenantContext,
    ruleId: string,
    input?: ConfirmRecurringRuleDto,
  ): Promise<ConfirmRecurringRuleResponseDto> {
    requireMenuAccess(ctx, "transactions");

    return this.repository.runInTransaction(async (uow) => {
      const rule = await uow.findRuleById(ctx.householdId, ruleId);
      if (!rule) {
        throw new NotFoundError(
          "Recurring rule not found",
          "RECURRING_RULE_NOT_FOUND",
        );
      }

      if (!rule.isActive) {
        throw new ValidationError(
          "Cannot confirm an inactive recurring rule",
          [{ field: "isActive", message: "Recurring rule is paused/inactive" }],
          "RECURRING_RULE_INACTIVE",
        );
      }

      if (ctx.role !== "OWNER" && rule.memberId !== ctx.memberId) {
        throw new ForbiddenError(
          "You can only confirm your own recurring rules",
          "MEMBER_VISIBILITY_DENIED",
        );
      }

      if (isCategoryRestrictedMember(ctx)) {
        assertCategoryAccess(ctx, rule.categoryId);
      }

      const previousRunDate = rule.nextRunDate;
      const nextRunDate = advanceNextRunDate(previousRunDate, rule.frequency);
      const occurrenceKey = buildRecurringOccurrenceKey(
        rule.id,
        previousRunDate,
      );

      // Optimistic claim prevents double-execution from concurrent requests
      const claimed = await uow.claimRuleOccurrence(
        ctx.householdId,
        rule.id,
        previousRunDate,
        nextRunDate,
      );
      if (!claimed) {
        throw new ConflictError(
          "This recurring occurrence has already been processed",
          "RECURRING_ALREADY_PROCESSED",
        );
      }

      const posted = await postRecurringTransactionInUow(uow, rule, {
        actorMemberId: ctx.memberId,
        txDate: input?.date ?? previousRunDate,
        amount: input?.amount,
        note: input?.note,
      });

      await uow.markReminderNotificationsRead(ctx.householdId, occurrenceKey);

      const updatedRule = await uow.findRuleById(ctx.householdId, rule.id);
      if (!updatedRule) {
        throw new NotFoundError(
          "Recurring rule not found",
          "RECURRING_RULE_NOT_FOUND",
        );
      }

      return toConfirmRecurringRuleDto({
        rule: updatedRule,
        transaction: posted.transaction,
        companionTransactions: posted.companionTransactions,
        previousRunDate,
        nextRunDate,
      });
    });
  }
}
