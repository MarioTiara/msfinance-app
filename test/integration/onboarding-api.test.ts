import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { POST as applyTemplatePost } from "@/app/api/v1/onboarding/apply-template/route";
import {
  countPresetCategories,
  getOnboardingPreset,
} from "@/modules/budgeting/domain/onboarding-templates";
import { prisma } from "@/shared/db/prisma";

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  token?: string,
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return new Request(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function registerOwner(
  householdName: string,
  email: string,
): Promise<{ accessToken: string; householdId: string; memberId: string }> {
  const res = await registerPost(
    jsonRequest("http://localhost/api/v1/auth/register", "POST", {
      householdName,
      name: "Owner",
      email,
      password: "Password123!",
    }),
  );
  expect(res.status).toBe(201);
  const body = await res.json();
  return {
    accessToken: body.data.accessToken,
    householdId: body.data.household.id,
    memberId: body.data.member.id,
  };
}

describe("Onboarding Preset Templates API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("seeds NEWLYWED_COUPLE starter categories atomically and is idempotent on repeat calls", async () => {
    const owner = await registerOwner("Couple Home", "couple@example.com");
    const expectedCounts = countPresetCategories(
      getOnboardingPreset("NEWLYWED_COUPLE"),
    );

    const firstRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "NEWLYWED_COUPLE" },
        owner.accessToken,
      ),
    );
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json();
    expect(firstBody.success).toBe(true);
    expect(firstBody.data.preset).toBe("NEWLYWED_COUPLE");
    expect(firstBody.data.createdCount).toBe(expectedCounts.totalCount);
    expect(firstBody.data.skippedCount).toBe(0);
    expect(firstBody.data.totalCategories).toBe(expectedCounts.totalCount);

    // Verify 2-level hierarchy & income classes in database
    const dbCategories = await prisma.category.findMany({
      where: { householdId: owner.householdId },
    });
    expect(dbCategories).toHaveLength(expectedCounts.totalCount);

    const incomeCats = dbCategories.filter((c) => c.type === "INCOME");
    const mainExpenseCats = dbCategories.filter(
      (c) => c.type === "EXPENSE" && c.parentId === null,
    );
    const subExpenseCats = dbCategories.filter(
      (c) => c.type === "EXPENSE" && c.parentId !== null,
    );

    expect(incomeCats).toHaveLength(expectedCounts.incomeCount);
    expect(incomeCats.every((c) => c.incomeClass !== null)).toBe(true);
    expect(mainExpenseCats).toHaveLength(expectedCounts.mainExpenseCount);
    expect(subExpenseCats).toHaveLength(expectedCounts.subExpenseCount);

    const mainIds = new Set(mainExpenseCats.map((c) => c.id));
    expect(subExpenseCats.every((c) => c.parentId && mainIds.has(c.parentId))).toBe(
      true,
    );

    const vehicleTax = subExpenseCats.find((c) => c.name === "Vehicle Tax");
    expect(vehicleTax?.isSinkingFund).toBe(true);

    // Repeat call must be 100% idempotent (0 created, all skipped, no duplicate rows)
    const secondRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "NEWLYWED_COUPLE" },
        owner.accessToken,
      ),
    );
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json();
    expect(secondBody.data.createdCount).toBe(0);
    expect(secondBody.data.skippedCount).toBe(expectedCounts.totalCount);

    const dbCountAfterRepeat = await prisma.category.count({
      where: { householdId: owner.householdId },
    });
    expect(dbCountAfterRepeat).toBe(expectedCounts.totalCount);
  });

  it("seeds FAMILY_WITH_CHILDREN and SANDWICH_GENERATION presets with Child Care and Family Support groups", async () => {
    const familyOwner = await registerOwner(
      "Family Home",
      "family@example.com",
    );
    const sandwichOwner = await registerOwner(
      "Sandwich Home",
      "sandwich@example.com",
    );

    const familyRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "FAMILY_WITH_CHILDREN" },
        familyOwner.accessToken,
      ),
    );
    expect(familyRes.status).toBe(200);
    const familyMainNames = (
      await prisma.category.findMany({
        where: {
          householdId: familyOwner.householdId,
          type: "EXPENSE",
          parentId: null,
        },
      })
    ).map((c) => c.name);
    expect(familyMainNames).toContain("Child Care & Education");
    expect(familyMainNames).not.toContain("Family Support");

    const sandwichRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "SANDWICH_GENERATION" },
        sandwichOwner.accessToken,
      ),
    );
    expect(sandwichRes.status).toBe(200);
    const sandwichCategories = await prisma.category.findMany({
      where: { householdId: sandwichOwner.householdId },
    });

    const familySupportMain = sandwichCategories.find(
      (c) =>
        c.type === "EXPENSE" &&
        c.parentId === null &&
        c.name === "Family Support",
    );
    expect(familySupportMain).toBeDefined();

    const familySupportSubs = sandwichCategories
      .filter((c) => c.parentId === familySupportMain?.id)
      .map((c) => c.name);
    expect(familySupportSubs).toEqual(
      expect.arrayContaining([
        "Parents Allowance",
        "Parents Insurance / BPJS",
        "Parents Medical & Care",
        "Sibling Allowance",
        "Family Tuition / Housing",
      ]),
    );

    // Upgrading Family with Children -> Sandwich Generation only adds missing Family Support group
    const upgradeRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "SANDWICH_GENERATION" },
        familyOwner.accessToken,
      ),
    );
    expect(upgradeRes.status).toBe(200);
    const upgradeBody = await upgradeRes.json();
    expect(upgradeBody.data.createdCount).toBe(6); // 1 main ("Family Support") + 5 sub-categories
    expect(upgradeBody.data.skippedCount).toBe(
      countPresetCategories(getOnboardingPreset("FAMILY_WITH_CHILDREN"))
        .totalCount,
    );
  });

  it("enforces Owner-only access, validates preset input, and isolates tenants strictly", async () => {
    const ownerA = await registerOwner("Household A", "owner-a@example.com");
    const ownerB = await registerOwner("Household B", "owner-b@example.com");

    // Create a non-owner member in Household A
    const createMemberRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Spouse A",
          email: "spouse-a@example.com",
          password: "Password123!",
        },
        ownerA.accessToken,
      ),
    );
    expect(createMemberRes.status).toBe(201);

    const loginRes = await loginPost(
      jsonRequest("http://localhost/api/v1/auth/login", "POST", {
        email: "spouse-a@example.com",
        password: "Password123!",
      }),
    );
    const memberToken: string = (await loginRes.json()).data.accessToken;

    // Non-owner rejected with 403 OWNER_REQUIRED
    const memberAttempt = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "NEWLYWED_COUPLE" },
        memberToken,
      ),
    );
    expect(memberAttempt.status).toBe(403);
    expect((await memberAttempt.json()).error.code).toBe("OWNER_REQUIRED");

    // Unauthenticated rejected with 401
    const unauthAttempt = await applyTemplatePost(
      jsonRequest("http://localhost/api/v1/onboarding/apply-template", "POST", {
        preset: "NEWLYWED_COUPLE",
      }),
    );
    expect(unauthAttempt.status).toBe(401);

    // Invalid preset rejected with 400 VALIDATION_ERROR
    const invalidAttempt = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        { preset: "INVALID_TEMPLATE" },
        ownerA.accessToken,
      ),
    );
    expect(invalidAttempt.status).toBe(400);
    expect((await invalidAttempt.json()).error.code).toBe("VALIDATION_ERROR");

    // Owner A attempting to spoof Household B's ID only seeds Household A
    const spoofedRes = await applyTemplatePost(
      jsonRequest(
        "http://localhost/api/v1/onboarding/apply-template",
        "POST",
        {
          preset: "SANDWICH_GENERATION",
          householdId: ownerB.householdId,
          household_id: ownerB.householdId,
        },
        ownerA.accessToken,
      ),
    );
    expect(spoofedRes.status).toBe(200);

    const householdBCount = await prisma.category.count({
      where: { householdId: ownerB.householdId },
    });
    expect(householdBCount).toBe(0);

    const householdACount = await prisma.category.count({
      where: { householdId: ownerA.householdId },
    });
    expect(householdACount).toBe(
      countPresetCategories(getOnboardingPreset("SANDWICH_GENERATION"))
        .totalCount,
    );
  });
});
