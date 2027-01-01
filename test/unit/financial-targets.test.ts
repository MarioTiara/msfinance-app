import { describe, expect, it, vi } from "vitest";
import {
  CreateFinancialTargetUseCase,
  ListFinancialTargetsUseCase,
} from "@/modules/wealth/application/financial-target.usecases";
import type { FinancialTargetEntity } from "@/modules/wealth/domain/financial-target.entity";
import type { FinancialTargetRepository } from "@/modules/wealth/domain/financial-target.repository";
import {
  computeFinancialTargetDeltaUpdate,
  computeFinancialTargetProgress,
  computeInvestmentTargetDelta,
  mergeFinancialTargetDeltas,
  validateFinancialTargetRules,
} from "@/modules/wealth/domain/financial-target.rules";
import { ALL_MENUS, type TenantContext } from "@/shared/auth/tenant-context";
import { ForbiddenError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

function makeContext(overrides?: Partial<TenantContext>): TenantContext {
  return {
    householdId: "hh_a",
    memberId: "owner_a",
    role: "OWNER",
    allowedMenus: [...ALL_MENUS],
    visibleMemberIds: ["owner_a"],
    isCategoryRestricted: false,
    allowedCategoryIds: [],
    ...overrides,
  };
}

function makeTarget(
  overrides?: Partial<FinancialTargetEntity>,
): FinancialTargetEntity {
  const now = new Date("2026-03-01T00:00:00.000Z");
  return {
    id: "ft_1",
    householdId: "hh_a",
    name: "House Down Payment",
    targetAmount: Money.fromString("100000000.00"),
    currentAmount: Money.fromString("25000000.00"),
    monthlyAllocation: Money.fromString("5000000.00"),
    fundingType: "MIXED",
    targetDate: new Date("2028-01-01T00:00:00.000Z"),
    status: "IN_PROGRESS",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Financial Targets & Auto-Progress domain rules (unit)", () => {
  it("validates target rules and resolves IN_PROGRESS, ACHIEVED, and ARCHIVED statuses", () => {
    expect(
      validateFinancialTargetRules({
        targetAmount: Money.fromString("10000000.00"),
        currentAmount: Money.fromString("2500000.00"),
        monthlyAllocation: Money.fromString("1000000.00"),
      }).status,
    ).toBe("IN_PROGRESS");

    expect(
      validateFinancialTargetRules({
        targetAmount: Money.fromString("10000000.00"),
        currentAmount: Money.fromString("10000000.00"),
        monthlyAllocation: null,
      }).status,
    ).toBe("ACHIEVED");

    expect(
      validateFinancialTargetRules({
        targetAmount: Money.fromString("10000000.00"),
        currentAmount: Money.fromString("10000000.00"),
        monthlyAllocation: null,
        requestedStatus: "ARCHIVED",
      }).status,
    ).toBe("ARCHIVED");

    // Rejects zero targetAmount or negative currentAmount
    expect(() =>
      validateFinancialTargetRules({
        targetAmount: Money.zero(),
        currentAmount: Money.zero(),
        monthlyAllocation: null,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateFinancialTargetRules({
        targetAmount: Money.fromString("1000000.00"),
        currentAmount: Money.fromString("-1.00"),
        monthlyAllocation: null,
      }),
    ).toThrow(ValidationError);
  });

  it("computes exact completionPercent, remainingAmount, and estimatedMonthsToTarget", () => {
    const partial = computeFinancialTargetProgress({
      targetAmount: Money.fromString("10000000.00"),
      currentAmount: Money.fromString("3333333.33"),
      monthlyAllocation: Money.fromString("2000000.00"),
    });
    expect(partial.remainingAmount.toDecimalString()).toBe("6666666.67");
    expect(partial.completionPercent).toBe(33.33);
    expect(partial.estimatedMonthsToTarget).toBe(4); // ceil(6.666M / 2M) = 4

    // Overfunded goal caps completionPercent at 100 and remainingAmount at 0.00
    const achieved = computeFinancialTargetProgress({
      targetAmount: Money.fromString("10000000.00"),
      currentAmount: Money.fromString("12500000.00"),
      monthlyAllocation: Money.fromString("1000000.00"),
    });
    expect(achieved.remainingAmount.toDecimalString()).toBe("0.00");
    expect(achieved.completionPercent).toBe(100);
    expect(achieved.estimatedMonthsToTarget).toBe(0);
  });

  it("computes auto-progress increments, rollbacks, status transitions, and merged deltas", () => {
    const target = makeTarget({
      targetAmount: Money.fromString("10000000.00"),
      currentAmount: Money.fromString("7000000.00"),
      status: "IN_PROGRESS",
    });

    // +3M achieves target
    const achieved = computeFinancialTargetDeltaUpdate(
      target,
      Money.fromString("3000000.00"),
    );
    expect(achieved.nextCurrentAmount.toDecimalString()).toBe("10000000.00");
    expect(achieved.nextStatus).toBe("ACHIEVED");

    // Rollback -3M reverts ACHIEVED -> IN_PROGRESS
    const reverted = computeFinancialTargetDeltaUpdate(
      {
        ...target,
        currentAmount: achieved.nextCurrentAmount,
        status: achieved.nextStatus,
      },
      Money.fromString("-3000000.00"),
    );
    expect(reverted.nextCurrentAmount.toDecimalString()).toBe("7000000.00");
    expect(reverted.nextStatus).toBe("IN_PROGRESS");

    // Rollback exceeding currentAmount clamps at 0.00
    const floored = computeFinancialTargetDeltaUpdate(
      target,
      Money.fromString("-99000000.00"),
    );
    expect(floored.nextCurrentAmount.toDecimalString()).toBe("0.00");
    expect(floored.nextStatus).toBe("IN_PROGRESS");

    // Preserves ARCHIVED status
    const archived = computeFinancialTargetDeltaUpdate(
      { ...target, status: "ARCHIVED" },
      Money.fromString("5000000.00"),
    );
    expect(archived.nextStatus).toBe("ARCHIVED");

    // Investment delta helper & merge helper
    expect(
      computeInvestmentTargetDelta(
        "BUY",
        Money.fromString("5000000.00"),
      ).toDecimalString(),
    ).toBe("5000000.00");
    expect(
      computeInvestmentTargetDelta(
        "SELL",
        Money.fromString("2000000.00"),
      ).toDecimalString(),
    ).toBe("-2000000.00");

    const merged = mergeFinancialTargetDeltas([
      { financialTargetId: "ft_1", delta: Money.fromString("-4000000.00") },
      { financialTargetId: "ft_1", delta: Money.fromString("6500000.00") },
      { financialTargetId: "ft_2", delta: Money.fromString("1000000.00") },
      { financialTargetId: "ft_2", delta: Money.fromString("-1000000.00") },
    ]);
    expect(merged).toEqual([
      { financialTargetId: "ft_1", delta: Money.fromString("2500000.00") },
    ]);
  });

  it("enforces wealth menu RBAC on Financial Target use cases", async () => {
    const repo: FinancialTargetRepository = {
      list: vi.fn().mockResolvedValue([makeTarget()]),
      findById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };

    const childNoWealth = makeContext({
      memberId: "child_a",
      role: "MEMBER",
      allowedMenus: ["transactions", "budgets"],
    });

    await expect(
      new ListFinancialTargetsUseCase(repo).execute(childNoWealth),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      new CreateFinancialTargetUseCase(repo).execute(childNoWealth, {
        name: "Goal",
        targetAmount: Money.fromString("5000000.00"),
        currentAmount: Money.zero(),
        monthlyAllocation: null,
        fundingType: "CASH",
        targetDate: null,
      }),
    ).rejects.toThrow(ForbiddenError);
  });
});
