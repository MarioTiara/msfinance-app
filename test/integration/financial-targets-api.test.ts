import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  DELETE as targetDelete,
  GET as targetGet,
  PATCH as targetPatch,
} from "@/app/api/v1/financial-targets/[id]/route";
import {
  GET as targetsListGet,
  POST as targetsCreatePost,
} from "@/app/api/v1/financial-targets/route";
import { DELETE as investmentDelete } from "@/app/api/v1/investments/[id]/route";
import { POST as investmentsCreatePost } from "@/app/api/v1/investments/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import {
  DELETE as physicalAssetDelete,
  PATCH as physicalAssetPatch,
} from "@/app/api/v1/physical-assets/[id]/route";
import { POST as physicalAssetsCreatePost } from "@/app/api/v1/physical-assets/route";
import {
  DELETE as txDelete,
  PATCH as txPatch,
} from "@/app/api/v1/transactions/[id]/route";
import { POST as txCreatePost } from "@/app/api/v1/transactions/route";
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

function authGet(url: string, token: string): Request {
  return new Request(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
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

async function createAndLoginMember(
  ownerToken: string,
  input: {
    name: string;
    email: string;
    allowedMenus: string[];
    visibleMemberIds: string[];
  },
): Promise<{ id: string; accessToken: string }> {
  const createRes = await membersCreatePost(
    jsonRequest(
      "http://localhost/api/v1/members",
      "POST",
      {
        ...input,
        password: "Password123!",
      },
      ownerToken,
    ),
  );
  expect(createRes.status).toBe(201);
  const memberId: string = (await createRes.json()).data.id;

  const loginRes = await loginPost(
    jsonRequest("http://localhost/api/v1/auth/login", "POST", {
      email: input.email,
      password: "Password123!",
    }),
  );
  expect(loginRes.status).toBe(200);
  const accessToken: string = (await loginRes.json()).data.accessToken;

  return { id: memberId, accessToken };
}

async function fetchTarget(token: string, id: string) {
  const res = await targetGet(
    authGet(`http://localhost/api/v1/financial-targets/${id}`, token),
    { params: Promise.resolve({ id }) },
  );
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

describe("Financial Targets & Auto-Progress API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("supports Financial Target CRUD and auto-progress updates across SAVING create, edit, reassign, and delete", async () => {
    const owner = await registerOwner("Goal Home", "goal-owner@example.com");

    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Main",
              type: "BANK",
              isShared: true,
              balance: "50000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const pocket = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "House Pocket",
              type: "POCKET",
              isShared: true,
              balance: "0.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Create two Financial Targets
    const target1Res = await targetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/financial-targets",
        "POST",
        {
          name: "House DP",
          targetAmount: "10000000.00",
          monthlyAllocation: "2000000.00",
          fundingType: "CASH",
          targetDate: "2027-01-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(target1Res.status).toBe(201);
    const target1 = (await target1Res.json()).data;
    expect(target1.currentAmount).toBe("0.00");
    expect(target1.completionPercent).toBe(0);
    expect(target1.estimatedMonthsToTarget).toBe(5);
    expect(target1.status).toBe("IN_PROGRESS");

    const target2 = (
      await (
        await targetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/financial-targets",
            "POST",
            {
              name: "Education Fund",
              targetAmount: "20000000.00",
              fundingType: "MIXED",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 2. Create SAVING linked to target1 -> +4,000,000.00 (40%, IN_PROGRESS)
    const savingRes = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "SAVING",
          amount: "4000000.00",
          accountSourceId: bank.id,
          accountDestId: pocket.id,
          financialTargetId: target1.id,
          date: "2026-03-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(savingRes.status).toBe(201);
    const savingTx = (await savingRes.json()).data.transaction;
    expect(savingTx.financialTargetId).toBe(target1.id);

    const t1AfterSave = await fetchTarget(owner.accessToken, target1.id);
    expect(t1AfterSave.currentAmount).toBe("4000000.00");
    expect(t1AfterSave.remainingAmount).toBe("6000000.00");
    expect(t1AfterSave.completionPercent).toBe(40);
    expect(t1AfterSave.estimatedMonthsToTarget).toBe(3);
    expect(t1AfterSave.status).toBe("IN_PROGRESS");

    // 3. Edit SAVING amount to 10,000,000.00 -> target1 auto-transitions to ACHIEVED (100%)
    const patchSavingRes = await txPatch(
      jsonRequest(
        `http://localhost/api/v1/transactions/${savingTx.id}`,
        "PATCH",
        { amount: "10000000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: savingTx.id }) },
    );
    expect(patchSavingRes.status).toBe(200);

    const t1AfterEdit = await fetchTarget(owner.accessToken, target1.id);
    expect(t1AfterEdit.currentAmount).toBe("10000000.00");
    expect(t1AfterEdit.completionPercent).toBe(100);
    expect(t1AfterEdit.status).toBe("ACHIEVED");

    // 4. Reassign SAVING from target1 to target2 -> target1 rolls back to 0 (IN_PROGRESS), target2 jumps to 10M (50%)
    const reassignRes = await txPatch(
      jsonRequest(
        `http://localhost/api/v1/transactions/${savingTx.id}`,
        "PATCH",
        { financialTargetId: target2.id },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: savingTx.id }) },
    );
    expect(reassignRes.status).toBe(200);

    const t1AfterReassign = await fetchTarget(owner.accessToken, target1.id);
    const t2AfterReassign = await fetchTarget(owner.accessToken, target2.id);
    expect(t1AfterReassign.currentAmount).toBe("0.00");
    expect(t1AfterReassign.status).toBe("IN_PROGRESS");
    expect(t2AfterReassign.currentAmount).toBe("10000000.00");
    expect(t2AfterReassign.completionPercent).toBe(50);

    // 5. Delete SAVING -> target2 rolls back to 0.00
    const delSavingRes = await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${savingTx.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: savingTx.id }) },
    );
    expect(delSavingRes.status).toBe(200);

    const t2AfterDelete = await fetchTarget(owner.accessToken, target2.id);
    expect(t2AfterDelete.currentAmount).toBe("0.00");
    expect(t2AfterDelete.completionPercent).toBe(0);

    // 6. Archive target2 via PATCH & verify list filtering (hidden by default, visible with includeArchived=true)
    const archiveRes = await targetPatch(
      jsonRequest(
        `http://localhost/api/v1/financial-targets/${target2.id}`,
        "PATCH",
        { status: "ARCHIVED" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: target2.id }) },
    );
    expect(archiveRes.status).toBe(200);
    expect((await archiveRes.json()).data.status).toBe("ARCHIVED");

    const activeTargets = (
      await (
        await targetsListGet(
          authGet("http://localhost/api/v1/financial-targets", owner.accessToken),
        )
      ).json()
    ).data;
    expect(activeTargets.map((t: { id: string }) => t.id)).toEqual([target1.id]);

    // Rejects linking SAVING to ARCHIVED target
    const archivedLinkRes = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "SAVING",
          amount: "500000.00",
          accountSourceId: bank.id,
          accountDestId: pocket.id,
          financialTargetId: target2.id,
        },
        owner.accessToken,
      ),
    );
    expect(archivedLinkRes.status).toBe(400);
    expect((await archivedLinkRes.json()).error.code).toBe(
      "FINANCIAL_TARGET_ARCHIVED",
    );

    // Delete target1
    const delTargetRes = await targetDelete(
      jsonRequest(
        `http://localhost/api/v1/financial-targets/${target1.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: target1.id }) },
    );
    expect(delTargetRes.status).toBe(200);
  });

  it("auto-updates and rolls back Financial Target progress on INVEST (BUY/SELL/delete) and PhysicalAsset (create/edit/delete)", async () => {
    const owner = await registerOwner(
      "Wealth Goals",
      "wealth-goals@example.com",
    );

    const rdn = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "RDN",
              type: "BANK",
              isShared: true,
              balance: "50000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const retirementGoal = (
      await (
        await targetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/financial-targets",
            "POST",
            {
              name: "Retirement Portfolio",
              targetAmount: "10000000.00",
              fundingType: "STOCK",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. INVEST BUY: 5 lots BBCA @ 10,000 + 10,000 fee = 5,010,000 -> target +5,010,000
    const buyRes = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "BUY",
          units: 5,
          unitPrice: "10000.00",
          fee: "10000.00",
          accountSourceId: rdn.id,
          financialTargetId: retirementGoal.id,
          date: "2026-03-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(buyRes.status).toBe(201);
    const buyData = (await buyRes.json()).data;

    let goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("5010000.00");
    expect(goalState.completionPercent).toBe(50.1);

    // 2. INVEST SELL: 2 lots BBCA @ 11,000 - 5,000 fee = 2,195,000 -> target -2,195,000 = 2,815,000
    const sellRes = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "SELL",
          units: 2,
          unitPrice: "11000.00",
          fee: "5000.00",
          accountDestId: rdn.id,
          financialTargetId: retirementGoal.id,
          date: "2026-03-05T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(sellRes.status).toBe(201);
    const sellData = (await sellRes.json()).data;

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("2815000.00");

    // 3. Delete SELL via /api/v1/investments/[id] -> restores +2,195,000 -> 5,010,000
    const delSellRes = await investmentDelete(
      jsonRequest(
        `http://localhost/api/v1/investments/${sellData.investment.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: sellData.investment.id }) },
    );
    expect(delSellRes.status).toBe(200);

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("5010000.00");

    // 4. Create PhysicalAsset (PHYSICAL_GOLD 6,000,000) linked to same target -> 11,010,000 (ACHIEVED, 100%)
    const goldRes = await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "PHYSICAL_GOLD",
          name: "Antam 4g",
          acquisitionValue: "6000000.00",
          currentValue: "6000000.00",
          financialTargetId: retirementGoal.id,
        },
        owner.accessToken,
      ),
    );
    expect(goldRes.status).toBe(201);
    const goldAsset = (await goldRes.json()).data;

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("11010000.00");
    expect(goalState.completionPercent).toBe(100);
    expect(goalState.status).toBe("ACHIEVED");

    // 5. Edit PhysicalAsset currentValue down to 4,000,000 -> 9,010,000 (reverts to IN_PROGRESS, 90.1%)
    const patchGoldRes = await physicalAssetPatch(
      jsonRequest(
        `http://localhost/api/v1/physical-assets/${goldAsset.id}`,
        "PATCH",
        { currentValue: "4000000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: goldAsset.id }) },
    );
    expect(patchGoldRes.status).toBe(200);

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("9010000.00");
    expect(goalState.completionPercent).toBe(90.1);
    expect(goalState.status).toBe("IN_PROGRESS");

    // 6. Delete PhysicalAsset -> rolls back -4,000,000 -> 5,010,000
    const delGoldRes = await physicalAssetDelete(
      jsonRequest(
        `http://localhost/api/v1/physical-assets/${goldAsset.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: goldAsset.id }) },
    );
    expect(delGoldRes.status).toBe(200);

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("5010000.00");

    // 7. Delete BUY via unified DELETE /api/v1/transactions/[id] -> rolls back -5,010,000 -> 0.00
    const delBuyTxRes = await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${buyData.transaction.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: buyData.transaction.id }) },
    );
    expect(delBuyTxRes.status).toBe(200);

    goalState = await fetchTarget(owner.accessToken, retirementGoal.id);
    expect(goalState.currentAmount).toBe("0.00");
    expect(goalState.completionPercent).toBe(0);
  });

  it("enforces multi-tenant household_id isolation and wealth menu RBAC on financial targets", async () => {
    const ownerA = await registerOwner("Household A", "a-ft@example.com");
    const ownerB = await registerOwner("Household B", "b-ft@example.com");

    const pocketA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            { name: "Pocket A", type: "POCKET", balance: "1000000.00" },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const targetB = (
      await (
        await targetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/financial-targets",
            "POST",
            {
              name: "Household B Goal",
              targetAmount: "50000000.00",
              fundingType: "CASH",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Cross-tenant isolation: Owner A cannot read, update, delete, or link a SAVING/PhysicalAsset to Household B's target
    expect(
      (
        await targetGet(
          authGet(
            `http://localhost/api/v1/financial-targets/${targetB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: targetB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await targetPatch(
          jsonRequest(
            `http://localhost/api/v1/financial-targets/${targetB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: targetB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await targetDelete(
          jsonRequest(
            `http://localhost/api/v1/financial-targets/${targetB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: targetB.id }) },
        )
      ).status,
    ).toBe(404);

    const crossTenantSaving = await txCreatePost(
      jsonRequest(
        "http://localhost/api/v1/transactions",
        "POST",
        {
          type: "SAVING",
          amount: "500000.00",
          accountDestId: pocketA.id,
          financialTargetId: targetB.id,
        },
        ownerA.accessToken,
      ),
    );
    expect(crossTenantSaving.status).toBe(400);
    expect((await crossTenantSaving.json()).error.code).toBe(
      "FINANCIAL_TARGET_NOT_FOUND",
    );

    const crossTenantAsset = await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "PHYSICAL_GOLD",
          name: "Cross Gold",
          acquisitionValue: "1000000.00",
          financialTargetId: targetB.id,
        },
        ownerA.accessToken,
      ),
    );
    expect(crossTenantAsset.status).toBe(400);
    expect((await crossTenantAsset.json()).error.code).toBe(
      "FINANCIAL_TARGET_NOT_FOUND",
    );

    // 2. RBAC: Member without "wealth" menu gets 403
    const childNoWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-ft@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    expect(
      (
        await targetsListGet(
          authGet(
            "http://localhost/api/v1/financial-targets",
            childNoWealth.accessToken,
          ),
        )
      ).status,
    ).toBe(403);
  });
});
