import type { FinancialTargetRepository } from "@/modules/wealth/domain/financial-target.repository";
import {
  computeCompletionPercent,
  validateFinancialTargetRules,
} from "@/modules/wealth/domain/financial-target.rules";
import {
  toFinancialTargetDto,
  type CreateFinancialTargetDto,
  type FinancialTargetDto,
  type ListFinancialTargetsQueryDto,
  type UpdateFinancialTargetDto,
} from "@/modules/wealth/interface/financial-target.dto";
import { requireMenuAccess } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

export interface ListFinancialTargetsResult {
  items: FinancialTargetDto[];
  meta: {
    total: number;
    totalTargetAmount: string;
    totalCurrentAmount: string;
    overallCompletionPercent: number;
  };
}

export class ListFinancialTargetsUseCase {
  constructor(private readonly repository: FinancialTargetRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListFinancialTargetsQueryDto,
  ): Promise<ListFinancialTargetsResult> {
    requireMenuAccess(ctx, "wealth");

    const rows = await this.repository.list(ctx.householdId, {
      status: query?.status,
      fundingType: query?.fundingType,
      includeArchived: query?.includeArchived ?? false,
    });

    let totalTarget = Money.zero();
    let totalCurrent = Money.zero();
    for (const row of rows) {
      totalTarget = totalTarget.add(row.targetAmount);
      totalCurrent = totalCurrent.add(row.currentAmount);
    }

    return {
      items: rows.map(toFinancialTargetDto),
      meta: {
        total: rows.length,
        totalTargetAmount: totalTarget.toDecimalString(),
        totalCurrentAmount: totalCurrent.toDecimalString(),
        overallCompletionPercent: computeCompletionPercent(
          totalCurrent,
          totalTarget,
        ),
      },
    };
  }
}

export class GetFinancialTargetUseCase {
  constructor(private readonly repository: FinancialTargetRepository) {}

  public async execute(
    ctx: TenantContext,
    targetId: string,
  ): Promise<FinancialTargetDto> {
    requireMenuAccess(ctx, "wealth");

    const target = await this.repository.findById(ctx.householdId, targetId);
    if (!target) {
      throw new NotFoundError(
        "Financial target not found",
        "FINANCIAL_TARGET_NOT_FOUND",
      );
    }

    return toFinancialTargetDto(target);
  }
}

export class CreateFinancialTargetUseCase {
  constructor(private readonly repository: FinancialTargetRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreateFinancialTargetDto,
  ): Promise<FinancialTargetDto> {
    requireMenuAccess(ctx, "wealth");

    const { status } = validateFinancialTargetRules({
      targetAmount: input.targetAmount,
      currentAmount: input.currentAmount,
      monthlyAllocation: input.monthlyAllocation,
    });

    const created = await this.repository.create(ctx.householdId, {
      name: input.name.trim(),
      targetAmount: input.targetAmount,
      currentAmount: input.currentAmount,
      monthlyAllocation: input.monthlyAllocation,
      fundingType: input.fundingType,
      targetDate: input.targetDate,
      status,
    });

    return toFinancialTargetDto(created);
  }
}

export class UpdateFinancialTargetUseCase {
  constructor(private readonly repository: FinancialTargetRepository) {}

  public async execute(
    ctx: TenantContext,
    targetId: string,
    input: UpdateFinancialTargetDto,
  ): Promise<FinancialTargetDto> {
    requireMenuAccess(ctx, "wealth");

    const existing = await this.repository.findById(ctx.householdId, targetId);
    if (!existing) {
      throw new NotFoundError(
        "Financial target not found",
        "FINANCIAL_TARGET_NOT_FOUND",
      );
    }

    const nextTargetAmount = input.targetAmount ?? existing.targetAmount;
    const nextCurrentAmount = input.currentAmount ?? existing.currentAmount;
    const nextMonthlyAllocation =
      input.monthlyAllocation !== undefined
        ? input.monthlyAllocation
        : existing.monthlyAllocation;
    const requestedStatus =
      input.status !== undefined
        ? input.status
        : existing.status === "ARCHIVED"
          ? "ARCHIVED"
          : undefined;

    const { status } = validateFinancialTargetRules({
      targetAmount: nextTargetAmount,
      currentAmount: nextCurrentAmount,
      monthlyAllocation: nextMonthlyAllocation,
      requestedStatus,
    });

    const updated = await this.repository.update(ctx.householdId, targetId, {
      name: input.name?.trim(),
      targetAmount: input.targetAmount,
      currentAmount: input.currentAmount,
      monthlyAllocation: input.monthlyAllocation,
      fundingType: input.fundingType,
      targetDate: input.targetDate,
      status,
    });

    if (!updated) {
      throw new NotFoundError(
        "Financial target not found",
        "FINANCIAL_TARGET_NOT_FOUND",
      );
    }

    return toFinancialTargetDto(updated);
  }
}

export class DeleteFinancialTargetUseCase {
  constructor(private readonly repository: FinancialTargetRepository) {}

  public async execute(
    ctx: TenantContext,
    targetId: string,
  ): Promise<{ deleted: true; id: string }> {
    requireMenuAccess(ctx, "wealth");

    const deleted = await this.repository.delete(ctx.householdId, targetId);
    if (!deleted) {
      throw new NotFoundError(
        "Financial target not found",
        "FINANCIAL_TARGET_NOT_FOUND",
      );
    }

    return { deleted: true, id: targetId };
  }
}
