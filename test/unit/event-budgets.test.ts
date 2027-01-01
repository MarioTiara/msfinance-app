import { describe, expect, it, vi } from "vitest";
import {
  CreateEventBudgetUseCase,
  ListEventBudgetsUseCase,
} from "@/modules/wealth/application/event-budget.usecases";
import type {
  EventBudgetEntity,
  EventExpenseEntry,
} from "@/modules/wealth/domain/event-budget.entity";
import type { EventBudgetRepository } from "@/modules/wealth/domain/event-budget.repository";
import {
  aggregateEventBudgetRealization,
  filterRegularMonthlyExpenses,
  validateEventBudgetRules,
} from "@/modules/wealth/domain/event-budget.rules";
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

function makeEventBudget(): EventBudgetEntity {
  const now = new Date("2026-03-01T00:00:00.000Z");
  return {
    id: "eb_1",
    householdId: "hh_a",
    name: "Lebaran 2026",
    fundingSourceNote: "THR Bonus",
    status: "ACTIVE",
    startDate: new Date("2026-03-15T00:00:00.000Z"),
    endDate: new Date("2026-04-10T00:00:00.000Z"),
    items: [
      {
        id: "item_mudik",
        householdId: "hh_a",
        eventBudgetId: "eb_1",
        itemName: "Mudik Tickets",
        plannedAmount: Money.fromString("5000000.00"),
        note: "Train & toll",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "item_thr",
        householdId: "hh_a",
        eventBudgetId: "eb_1",
        itemName: "THR Family",
        plannedAmount: Money.fromString("3000000.00"),
        note: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "item_hampers",
        householdId: "hh_a",
        eventBudgetId: "eb_1",
        itemName: "Hampers",
        plannedAmount: Money.fromString("1000000.00"),
        note: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

describe("Event / Project Budget (RAB) domain rules (unit)", () => {
  it("validates date ranges, duplicate item names, and non-negative planned amounts", () => {
    expect(() =>
      validateEventBudgetRules({
        startDate: new Date("2026-04-10T00:00:00.000Z"),
        endDate: new Date("2026-04-01T00:00:00.000Z"),
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateEventBudgetRules({
        startDate: null,
        endDate: null,
        items: [
          { itemName: "Catering", plannedAmount: Money.fromString("5000000.00") },
          { itemName: "catering", plannedAmount: Money.fromString("1000000.00") },
        ],
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateEventBudgetRules({
        startDate: null,
        endDate: null,
        items: [
          { itemName: "Negative", plannedAmount: Money.fromString("-100.00") },
        ],
      }),
    ).toThrow(ValidationError);
  });

  it("aggregates Planned vs Actual RAB line items, unallocated expenses, and exact status badges", () => {
    const budget = makeEventBudget();
    const expenses: EventExpenseEntry[] = [
      {
        transactionId: "tx_1",
        memberId: "owner_a",
        memberName: "Owner",
        eventBudgetId: "eb_1",
        eventBudgetItemId: "item_mudik",
        amount: Money.fromString("4500000.00"),
        date: new Date("2026-03-20T00:00:00.000Z"),
        note: "Train tickets",
      },
      {
        transactionId: "tx_2",
        memberId: "owner_a",
        memberName: "Owner",
        eventBudgetId: "eb_1",
        eventBudgetItemId: "item_thr",
        amount: Money.fromString("3500000.00"),
        date: new Date("2026-03-25T00:00:00.000Z"),
        note: "Extra envelopes",
      },
      {
        transactionId: "tx_3",
        memberId: "owner_a",
        memberName: "Owner",
        eventBudgetId: "eb_1",
        eventBudgetItemId: "item_hampers",
        amount: Money.fromString("1000000.00"),
        date: new Date("2026-03-26T00:00:00.000Z"),
        note: "Exact hampers",
      },
      {
        transactionId: "tx_4",
        memberId: "owner_a",
        memberName: "Owner",
        eventBudgetId: "eb_1",
        eventBudgetItemId: null,
        amount: Money.fromString("500000.00"),
        date: new Date("2026-03-27T00:00:00.000Z"),
        note: "Misc parking & snacks",
      },
    ];

    const summary = aggregateEventBudgetRealization(budget, expenses);

    const mudik = summary.items.find((i) => i.itemId === "item_mudik")!;
    expect(mudik.actualAmount.toDecimalString()).toBe("4500000.00");
    expect(mudik.remainingBalance.toDecimalString()).toBe("500000.00");
    expect(mudik.utilizationPercent).toBe(90);
    expect(mudik.status).toBe("UNDERSPENDING");

    const thr = summary.items.find((i) => i.itemId === "item_thr")!;
    expect(thr.actualAmount.toDecimalString()).toBe("3500000.00");
    expect(thr.remainingBalance.toDecimalString()).toBe("-500000.00");
    expect(thr.status).toBe("OVERSPENDING");

    const hampers = summary.items.find((i) => i.itemId === "item_hampers")!;
    expect(hampers.status).toBe("ON_TRACK");
    expect(hampers.utilizationPercent).toBe(100);

    expect(summary.unallocatedExpenses.actualAmount.toDecimalString()).toBe(
      "500000.00",
    );
    expect(summary.unallocatedExpenses.transactionCount).toBe(1);

    // Totals: Planned 9M, Actual 9.5M -> Remaining -500k, OVERSPENDING
    expect(summary.totals.totalPlanned.toDecimalString()).toBe("9000000.00");
    expect(summary.totals.totalAllocatedActual.toDecimalString()).toBe(
      "9000000.00",
    );
    expect(summary.totals.totalUnallocatedActual.toDecimalString()).toBe(
      "500000.00",
    );
    expect(summary.totals.totalActual.toDecimalString()).toBe("9500000.00");
    expect(summary.totals.remainingBalance.toDecimalString()).toBe(
      "-500000.00",
    );
    expect(summary.totals.status).toBe("OVERSPENDING");
    expect(summary.totals.isIsolatedFromMonthlyBudget).toBe(true);
  });

  it("isolates RAB expenses from regular monthly expense averages via filterRegularMonthlyExpenses", () => {
    const mixedExpenses = [
      { id: "e1", amount: Money.fromString("300000.00"), eventBudgetId: null },
      { id: "e2", amount: Money.fromString("700000.00"), eventBudgetId: null },
      {
        id: "e3",
        amount: Money.fromString("12000000.00"),
        eventBudgetId: "eb_lebaran",
      },
    ];

    const regularOnly = filterRegularMonthlyExpenses(mixedExpenses);
    expect(regularOnly.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(
      Money.sum(regularOnly.map((e) => e.amount)).toDecimalString(),
    ).toBe("1000000.00");
  });

  it("enforces wealth menu RBAC on Event Budget use cases", async () => {
    const repo: EventBudgetRepository = {
      list: vi.fn().mockResolvedValue([]),
      findById: vi.fn(),
      listExpensesForEventBudgets: vi.fn().mockResolvedValue([]),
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
      new ListEventBudgetsUseCase(repo).execute(childNoWealth),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      new CreateEventBudgetUseCase(repo).execute(childNoWealth, {
        name: "Unauthorized RAB",
        fundingSourceNote: null,
        startDate: null,
        endDate: null,
        items: [],
      }),
    ).rejects.toThrow(ForbiddenError);
  });
});
