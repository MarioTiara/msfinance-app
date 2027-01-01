import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as accountDelete } from "@/app/api/v1/accounts/[id]/route";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import { PUT as marketValuesUpsertPut } from "@/app/api/v1/asset-market-values/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as investmentsCreatePost } from "@/app/api/v1/investments/route";
import { POST as payInstallmentPost } from "@/app/api/v1/loans/[id]/installments/[installmentId]/pay/route";
import { POST as loansCreatePost } from "@/app/api/v1/loans/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import {
  DELETE as physicalAssetDelete,
  GET as physicalAssetGet,
  PATCH as physicalAssetPatch,
} from "@/app/api/v1/physical-assets/[id]/route";
import {
  GET as physicalAssetsListGet,
  POST as physicalAssetsCreatePost,
} from "@/app/api/v1/physical-assets/route";
import { GET as netWorthGet } from "@/app/api/v1/wealth/net-worth/route";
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

describe("Derived Liquid Assets, Physical Assets & Net Worth API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("supports full Physical Assets CRUD with valuation metrics, depreciation/appreciation, and annual tax", async () => {
    const owner = await registerOwner("Assets Home", "assets-owner@example.com");

    // 1. Create VEHICLE with depreciation & annual STNK tax
    const carRes = await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "VEHICLE",
          name: "Honda HR-V",
          detail: "2023 White",
          acquisitionValue: "350000000.00",
          currentValue: "300000000.00",
          annualDepreciationRate: "10.00",
          annualTaxAmount: "4500000.00",
          acquiredAt: "2023-06-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(carRes.status).toBe(201);
    const car = (await carRes.json()).data;
    expect(car.unrealizedGainLoss).toBe("-50000000.00");
    expect(car.projectedOneYearValue).toBe("270000000.00");
    expect(car.netAnnualHoldingImpact).toBe("-34500000.00");

    // 2. Create PROPERTY with appreciation & PBB tax
    const houseRes = await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "PROPERTY",
          name: "Family House",
          acquisitionValue: "800000000.00",
          currentValue: "950000000.00",
          annualAppreciationRate: "6.00",
          annualTaxAmount: "2000000.00",
        },
        owner.accessToken,
      ),
    );
    expect(houseRes.status).toBe(201);
    const house = (await houseRes.json()).data;
    expect(house.unrealizedGainLoss).toBe("150000000.00");
    expect(house.projectedOneYearValue).toBe("1007000000.00");

    // Rejects conflicting depreciation + appreciation
    const conflictingRes = await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "LAND",
          name: "Conflict Plot",
          acquisitionValue: "100000000.00",
          annualDepreciationRate: "5.00",
          annualAppreciationRate: "5.00",
        },
        owner.accessToken,
      ),
    );
    expect(conflictingRes.status).toBe(400);
    expect((await conflictingRes.json()).error.code).toBe(
      "CONFLICTING_VALUATION_RATES",
    );

    // 3. List all physical assets & verify summary meta
    const listRes = await physicalAssetsListGet(
      authGet("http://localhost/api/v1/physical-assets", owner.accessToken),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data).toHaveLength(2);
    expect(listBody.meta.totalAcquisitionValue).toBe("1150000000.00");
    expect(listBody.meta.totalCurrentValue).toBe("1250000000.00");
    expect(listBody.meta.totalUnrealizedGainLoss).toBe("100000000.00");
    expect(listBody.meta.totalAnnualTaxAmount).toBe("6500000.00");

    // 4. Filter by assetType
    const vehiclesOnly = (
      await (
        await physicalAssetsListGet(
          authGet(
            "http://localhost/api/v1/physical-assets?assetType=VEHICLE",
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(vehiclesOnly).toHaveLength(1);
    expect(vehiclesOnly[0].id).toBe(car.id);

    // 5. GET & PATCH physical asset
    const getRes = await physicalAssetGet(
      authGet(
        `http://localhost/api/v1/physical-assets/${car.id}`,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: car.id }) },
    );
    expect(getRes.status).toBe(200);

    const patchRes = await physicalAssetPatch(
      jsonRequest(
        `http://localhost/api/v1/physical-assets/${car.id}`,
        "PATCH",
        { currentValue: "285000000.00", annualTaxAmount: "4200000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: car.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchedCar = (await patchRes.json()).data;
    expect(patchedCar.currentValue).toBe("285000000.00");
    expect(patchedCar.unrealizedGainLoss).toBe("-65000000.00");

    // 6. DELETE physical asset
    const delRes = await physicalAssetDelete(
      jsonRequest(
        `http://localhost/api/v1/physical-assets/${house.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: house.id }) },
    );
    expect(delRes.status).toBe(200);
    expect(
      (
        await (
          await physicalAssetsListGet(
            authGet("http://localhost/api/v1/physical-assets", owner.accessToken),
          )
        ).json()
      ).data,
    ).toHaveLength(1);
  });

  it("computes live Net Worth accurately across accounts, investments x market values, physical assets, and remaining debt", async () => {
    const owner = await registerOwner("NetWorth Home", "nw-owner@example.com");

    // 1. Accounts: BANK (Emergency 50M), EWALLET (2.5M), POCKET (10M), Archived CASH (0.5M), CREDIT_CARD (limit 20M)
    const bank = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA Emergency",
              type: "BANK",
              isShared: true,
              isEmergencyFund: true,
              balance: "50000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "GoPay",
          type: "EWALLET",
          isShared: true,
          balance: "2500000.00",
        },
        owner.accessToken,
      ),
    );

    await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Holiday Pocket",
          type: "POCKET",
          isShared: true,
          balance: "10000000.00",
        },
        owner.accessToken,
      ),
    );

    const archivedCash = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Old Cash",
              type: "CASH",
              isShared: true,
              balance: "500000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    await accountDelete(
      jsonRequest(
        `http://localhost/api/v1/accounts/${archivedCash.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: archivedCash.id }) },
    );

    const cc = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "Mandiri Visa",
              type: "CREDIT_CARD",
              isShared: true,
              creditLimit: "20000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 2. Investment: BUY 10 lots BBCA @ 10,000 + 15,000 fee = 10,015,000 from BANK
    // BANK balance -> 39,985,000; Total liquid cash -> 52,485,000
    await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "BUY",
          units: 10,
          unitPrice: "10000.00",
          fee: "15000.00",
          accountSourceId: bank.id,
          date: "2026-03-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // Market value BBCA = 11,500 -> Derived investment value = 10 * 100 * 11,500 = 11,500,000
    await marketValuesUpsertPut(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "PUT",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          currentPrice: "11500.00",
        },
        owner.accessToken,
      ),
    );

    // 3. Physical Assets: House (800M) + Car (180M) = 980M
    await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "PROPERTY",
          name: "Home",
          acquisitionValue: "700000000.00",
          currentValue: "800000000.00",
        },
        owner.accessToken,
      ),
    );
    await physicalAssetsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/physical-assets",
        "POST",
        {
          assetType: "VEHICLE",
          name: "Car",
          acquisitionValue: "220000000.00",
          currentValue: "180000000.00",
        },
        owner.accessToken,
      ),
    );

    // 4. Loans: BANK_LOAN (100M) + CC_FULL (5M) = 105M remaining debt
    await loansCreatePost(
      jsonRequest(
        "http://localhost/api/v1/loans",
        "POST",
        {
          name: "Renovation Loan",
          type: "BANK_LOAN",
          paymentScheme: "FIXED",
          principalAmount: "100000000.00",
          totalPayable: "110000000.00",
          tenorMonth: 12,
        },
        owner.accessToken,
      ),
    );

    const ccLoan = (
      await (
        await loansCreatePost(
          jsonRequest(
            "http://localhost/api/v1/loans",
            "POST",
            {
              name: "Appliances",
              type: "CREDIT_CARD",
              paymentScheme: "CC_FULL",
              accountId: cc.id,
              principalAmount: "5000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 5. Verify live Net Worth Summary
    const nw1 = (
      await (
        await netWorthGet(
          authGet("http://localhost/api/v1/wealth/net-worth", owner.accessToken),
        )
      ).json()
    ).data;

    expect(nw1.derivedLiquidAssets.totalCashAndBank).toBe("52485000.00");
    expect(nw1.derivedLiquidAssets.totalEmergencyFund).toBe("39985000.00");
    expect(nw1.derivedLiquidAssets.totalInvestments).toBe("11500000.00");
    expect(nw1.totalDerivedLiquidAssets).toBe("63985000.00");
    expect(nw1.totalPhysicalAssets).toBe("980000000.00");
    expect(nw1.totalAssets).toBe("1043985000.00");
    expect(nw1.totalRemainingDebt).toBe("105000000.00");
    expect(nw1.debt.activeLoansCount).toBe(2);
    expect(nw1.netWorth).toBe("938985000.00");

    // 6. Pay off 5M CC_FULL loan from BANK -> cash -5M, debt -5M => Net Worth remains identical!
    await payInstallmentPost(
      jsonRequest(
        `http://localhost/api/v1/loans/${ccLoan.id}/installments/${ccLoan.installments[0].id}/pay`,
        "POST",
        { accountSourceId: bank.id, date: "2026-03-10T00:00:00.000Z" },
        owner.accessToken,
      ),
      {
        params: Promise.resolve({
          id: ccLoan.id,
          installmentId: ccLoan.installments[0].id,
        }),
      },
    );

    const nw2 = (
      await (
        await netWorthGet(
          authGet("http://localhost/api/v1/wealth/net-worth", owner.accessToken),
        )
      ).json()
    ).data;
    expect(nw2.derivedLiquidAssets.totalCashAndBank).toBe("47485000.00");
    expect(nw2.totalRemainingDebt).toBe("100000000.00");
    expect(nw2.debt.activeLoansCount).toBe(1);
    expect(nw2.netWorth).toBe("938985000.00");

    // 7. Update BBCA market value to 12,000 (+500k) -> live Net Worth rises +500k immediately
    await marketValuesUpsertPut(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "PUT",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          currentPrice: "12000.00",
        },
        owner.accessToken,
      ),
    );

    const nw3 = (
      await (
        await netWorthGet(
          authGet("http://localhost/api/v1/wealth/net-worth", owner.accessToken),
        )
      ).json()
    ).data;
    expect(nw3.derivedLiquidAssets.totalInvestments).toBe("12000000.00");
    expect(nw3.netWorth).toBe("939485000.00");
  });

  it("enforces strict multi-tenant household_id isolation and granular wealth RBAC", async () => {
    const ownerA = await registerOwner("Household A", "a-nw@example.com");
    const ownerB = await registerOwner("Household B", "b-nw@example.com");

    // Household A: shared bank (10M) + owner personal cash (5M)
    await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Shared Bank A",
          type: "BANK",
          isShared: true,
          balance: "10000000.00",
        },
        ownerA.accessToken,
      ),
    );
    await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Owner Personal Cash",
          type: "CASH",
          isShared: false,
          ownerMemberId: ownerA.memberId,
          balance: "5000000.00",
        },
        ownerA.accessToken,
      ),
    );

    // Household B: massive physical asset & bank balance (must NEVER leak into A)
    await accountsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/accounts",
        "POST",
        {
          name: "Bank B",
          type: "BANK",
          isShared: true,
          balance: "999000000.00",
        },
        ownerB.accessToken,
      ),
    );
    const assetB = (
      await (
        await physicalAssetsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/physical-assets",
            "POST",
            {
              assetType: "PROPERTY",
              name: "Villa B",
              acquisitionValue: "5000000000.00",
              currentValue: "5000000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Multi-tenant isolation
    expect(
      (
        await physicalAssetGet(
          authGet(
            `http://localhost/api/v1/physical-assets/${assetB.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: assetB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await physicalAssetPatch(
          jsonRequest(
            `http://localhost/api/v1/physical-assets/${assetB.id}`,
            "PATCH",
            { name: "Hijacked" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: assetB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await physicalAssetDelete(
          jsonRequest(
            `http://localhost/api/v1/physical-assets/${assetB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: assetB.id }) },
        )
      ).status,
    ).toBe(404);

    const nwOwnerA = (
      await (
        await netWorthGet(
          authGet(
            "http://localhost/api/v1/wealth/net-worth",
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(nwOwnerA.netWorth).toBe("15000000.00");

    // 2. RBAC: Member without "wealth" menu gets 403
    const childNoWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-nw@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    expect(
      (
        await physicalAssetsListGet(
          authGet(
            "http://localhost/api/v1/physical-assets",
            childNoWealth.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await netWorthGet(
          authGet(
            "http://localhost/api/v1/wealth/net-worth",
            childNoWealth.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    // 3. RBAC: Member with "wealth" menu but without ownerA visibility sees ONLY shared 10M (not Owner's personal 5M)
    const relativeWithWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Relative",
      email: "rel-nw@example.com",
      allowedMenus: ["wealth"],
      visibleMemberIds: [],
    });

    const nwRelative = (
      await (
        await netWorthGet(
          authGet(
            "http://localhost/api/v1/wealth/net-worth",
            relativeWithWealth.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(nwRelative.derivedLiquidAssets.totalCashAndBank).toBe("10000000.00");
    expect(nwRelative.netWorth).toBe("10000000.00");
  });
});
