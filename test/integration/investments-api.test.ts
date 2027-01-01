import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accountsCreatePost } from "@/app/api/v1/accounts/route";
import {
  DELETE as marketValueDelete,
  GET as marketValueGet,
  PATCH as marketValuePatch,
} from "@/app/api/v1/asset-market-values/[id]/route";
import {
  GET as marketValuesListGet,
  POST as marketValuesCreatePost,
  PUT as marketValuesUpsertPut,
} from "@/app/api/v1/asset-market-values/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  DELETE as investmentDelete,
  GET as investmentGet,
} from "@/app/api/v1/investments/[id]/route";
import {
  GET as investmentsListGet,
  POST as investmentsCreatePost,
} from "@/app/api/v1/investments/route";
import { POST as membersCreatePost } from "@/app/api/v1/members/route";
import { DELETE as txDelete } from "@/app/api/v1/transactions/[id]/route";
import { RecordInvestmentUseCase } from "@/modules/wealth/application/investment.usecases";
import { PrismaInvestmentRepository } from "@/modules/wealth/infrastructure/prisma-investment.repository";
import { ALL_MENUS } from "@/shared/auth/tenant-context";
import { prisma } from "@/shared/db/prisma";
import { Money } from "@/shared/domain/money";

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

describe("Wealth Management — Investments & Asset Market Values API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("records STOCK BUY/SELL (lots * 100 * price +/- fee) and GOLD_DIGITAL, updates balances, and rolls back on delete", async () => {
    const owner = await registerOwner("Wealth Home", "wealth-owner@example.com");

    const rdn = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "BCA RDN",
              type: "BANK",
              isShared: true,
              balance: "30000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. BUY 10 lots BBCA @ 9,500 + 14,250 fee = 9,514,250.00
    const buy1Res = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "bbca",
          action: "BUY",
          units: 10,
          unitPrice: "9500.00",
          fee: "14250.00",
          accountSourceId: rdn.id,
          date: "2026-03-01T09:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(buy1Res.status).toBe(201);
    const buy1 = (await buy1Res.json()).data;
    expect(buy1.investment.tickerOrName).toBe("BBCA");
    expect(buy1.investment.units).toBe("10.0000");
    expect(buy1.investment.totalAmount).toBe("9514250.00");
    expect(buy1.transaction.type).toBe("INVEST");
    expect(buy1.transaction.amount).toBe("9514250.00");

    // Balance: 30,000,000 - 9,514,250 = 20,485,750.00
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("20485750.00");

    // 2. Rejects fractional stock lots
    const badLotsRes = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "BUY",
          units: "2.5",
          unitPrice: "9500.00",
          accountSourceId: rdn.id,
        },
        owner.accessToken,
      ),
    );
    expect(badLotsRes.status).toBe(400);
    expect((await badLotsRes.json()).error.code).toBe("INVALID_STOCK_LOTS");

    // 3. BUY 2.5000g GOLD_DIGITAL @ 1,400,000 = 3,500,000.00
    const goldBuyRes = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "GOLD_DIGITAL",
          tickerOrName: "Pegadaian Gold",
          action: "BUY",
          units: "2.5",
          unitPrice: "1400000.00",
          accountSourceId: rdn.id,
          date: "2026-03-02T09:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(goldBuyRes.status).toBe(201);
    const goldBuy = (await goldBuyRes.json()).data;
    expect(goldBuy.investment.units).toBe("2.5000");
    expect(goldBuy.investment.totalAmount).toBe("3500000.00");

    // Balance: 20,485,750 - 3,500,000 = 16,985,750.00
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("16985750.00");

    // 4. Rejects overselling BBCA (12 lots > 10 held)
    const oversellRes = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "SELL",
          units: 12,
          unitPrice: "10500.00",
          accountDestId: rdn.id,
        },
        owner.accessToken,
      ),
    );
    expect(oversellRes.status).toBe(400);
    expect((await oversellRes.json()).error.code).toBe(
      "INSUFFICIENT_INVESTMENT_UNITS",
    );

    // 5. SELL 4 lots BBCA @ 10,500 - 10,500 fee = 4,189,500.00
    const sell1Res = await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          action: "SELL",
          units: 4,
          unitPrice: "10500.00",
          fee: "10500.00",
          accountDestId: rdn.id,
          date: "2026-03-05T09:00:00.000Z",
        },
        owner.accessToken,
      ),
    );
    expect(sell1Res.status).toBe(201);
    const sell1 = (await sell1Res.json()).data;
    expect(sell1.investment.totalAmount).toBe("4189500.00");

    // Balance: 16,985,750 + 4,189,500 = 21,175,250.00
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("21175250.00");

    // 6. Cannot delete the 10-lot BUY while 4 lots were already sold (held=6, 6-10=-4)
    const underflowDel = await investmentDelete(
      jsonRequest(
        `http://localhost/api/v1/investments/${buy1.investment.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: buy1.investment.id }) },
    );
    expect(underflowDel.status).toBe(409);
    expect((await underflowDel.json()).error.code).toBe(
      "INVESTMENT_UNITS_UNDERFLOW",
    );

    // 7. Delete SELL via /api/v1/investments/[id] -> balance rolls back by -4,189,500.00 -> 16,985,750.00
    const delSellRes = await investmentDelete(
      jsonRequest(
        `http://localhost/api/v1/investments/${sell1.investment.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: sell1.investment.id }) },
    );
    expect(delSellRes.status).toBe(200);
    expect((await delSellRes.json()).data.reversedDeltas).toEqual([
      { accountId: rdn.id, delta: "-4189500.00" },
    ]);
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("16985750.00");

    // 8. Delete GOLD BUY via unified DELETE /api/v1/transactions/[id] -> rolls back +3,500,000.00 -> 20,485,750.00 and cascades Investment row
    const delGoldTxRes = await txDelete(
      jsonRequest(
        `http://localhost/api/v1/transactions/${goldBuy.transaction.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: goldBuy.transaction.id }) },
    );
    expect(delGoldTxRes.status).toBe(200);
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("20485750.00");
    expect(
      await prisma.investment.findUnique({
        where: { id: goldBuy.investment.id },
      }),
    ).toBeNull();
  });

  it("supports manual asset_market_values CRUD and computes live portfolio current value & unrealized gain/loss", async () => {
    const owner = await registerOwner("Portfolio Home", "port@example.com");

    const rdn = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "RDN Portfolio",
              type: "BANK",
              isShared: true,
              balance: "50000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    // Buy 10 lots BBCA @ 10,000 + 15,000 fee = 10,015,000.00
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
          accountSourceId: rdn.id,
          date: "2026-03-01T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // Buy 1000 units REKSADANA @ 1,500 = 1,500,000.00
    await investmentsCreatePost(
      jsonRequest(
        "http://localhost/api/v1/investments",
        "POST",
        {
          instrumentType: "REKSADANA",
          tickerOrName: "Sucorinvest Money Market",
          action: "BUY",
          units: "1000.0000",
          unitPrice: "1500.00",
          accountSourceId: rdn.id,
          date: "2026-03-02T00:00:00.000Z",
        },
        owner.accessToken,
      ),
    );

    // 1. POST /api/v1/asset-market-values
    const mvStockRes = await marketValuesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "bbca",
          currentPrice: "11000.00",
        },
        owner.accessToken,
      ),
    );
    expect(mvStockRes.status).toBe(201);
    const mvStock = (await mvStockRes.json()).data;
    expect(mvStock.tickerOrName).toBe("BBCA");
    expect(mvStock.currentPrice).toBe("11000.00");

    // Duplicate POST returns 409 Conflict
    const dupMv = await marketValuesCreatePost(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "POST",
        {
          instrumentType: "STOCK",
          tickerOrName: "BBCA",
          currentPrice: "11500.00",
        },
        owner.accessToken,
      ),
    );
    expect(dupMv.status).toBe(409);

    // PUT upserts REKSADANA market value
    const mvReksadanaRes = await marketValuesUpsertPut(
      jsonRequest(
        "http://localhost/api/v1/asset-market-values",
        "PUT",
        {
          instrumentType: "REKSADANA",
          tickerOrName: "Sucorinvest Money Market",
          currentPrice: "1620.00",
        },
        owner.accessToken,
      ),
    );
    expect(mvReksadanaRes.status).toBe(200);
    const mvReksadana = (await mvReksadanaRes.json()).data;

    // 2. GET /api/v1/investments returns live portfolio with unrealized gain/loss
    const list1 = (
      await (
        await investmentsListGet(
          authGet("http://localhost/api/v1/investments", owner.accessToken),
        )
      ).json()
    ).data;

    const bbca = list1.portfolio.holdings.find(
      (h: { tickerOrName: string }) => h.tickerOrName === "BBCA",
    );
    // 10 lots * 100 * 11,000 = 11,000,000 vs 10,015,000 -> +985,000 (+9.84%)
    expect(bbca.currentValue).toBe("11000000.00");
    expect(bbca.costBasis).toBe("10015000.00");
    expect(bbca.unrealizedGainLoss).toBe("985000.00");
    expect(bbca.unrealizedGainLossPercent).toBe(9.84);
    expect(bbca.hasMarketValue).toBe(true);

    const rd = list1.portfolio.holdings.find(
      (h: { instrumentType: string }) => h.instrumentType === "REKSADANA",
    );
    // 1000 * 1,620 = 1,620,000 vs 1,500,000 -> +120,000 (+8%)
    expect(rd.currentValue).toBe("1620000.00");
    expect(rd.unrealizedGainLoss).toBe("120000.00");
    expect(rd.unrealizedGainLossPercent).toBe(8);

    expect(list1.portfolio.totals.totalCostBasis).toBe("11515000.00");
    expect(list1.portfolio.totals.totalCurrentValue).toBe("12620000.00");
    expect(list1.portfolio.totals.totalUnrealizedGainLoss).toBe("1105000.00");

    // 3. PATCH /api/v1/asset-market-values/[id] updates BBCA price -> unrealized loss reflected immediately
    const patchRes = await marketValuePatch(
      jsonRequest(
        `http://localhost/api/v1/asset-market-values/${mvStock.id}`,
        "PATCH",
        { currentPrice: "9000.00" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: mvStock.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).data.currentPrice).toBe("9000.00");

    const list2 = (
      await (
        await investmentsListGet(
          authGet(
            "http://localhost/api/v1/investments?instrumentType=STOCK",
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(list2.portfolio.holdings[0].currentValue).toBe("9000000.00");
    expect(list2.portfolio.holdings[0].unrealizedGainLoss).toBe("-1015000.00");

    // 4. GET & DELETE /api/v1/asset-market-values/[id]
    const getMvRes = await marketValueGet(
      authGet(
        `http://localhost/api/v1/asset-market-values/${mvReksadana.id}`,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: mvReksadana.id }) },
    );
    expect(getMvRes.status).toBe(200);

    const delMvRes = await marketValueDelete(
      jsonRequest(
        `http://localhost/api/v1/asset-market-values/${mvReksadana.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: mvReksadana.id }) },
    );
    expect(delMvRes.status).toBe(200);

    const remainingMvs = (
      await (
        await marketValuesListGet(
          authGet(
            "http://localhost/api/v1/asset-market-values",
            owner.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(remainingMvs).toHaveLength(1);
  });

  it("rolls back the entire prisma.$transaction atomically if wallet balance update fails", async () => {
    const owner = await registerOwner("Atomic Inv", "atomic-inv@example.com");

    const rdn = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "RDN Atomic",
              type: "BANK",
              isShared: true,
              balance: "20000000.00",
            },
            owner.accessToken,
          ),
        )
      ).json()
    ).data;

    const baseRepo = new PrismaInvestmentRepository();
    const failingRepo: PrismaInvestmentRepository = Object.create(baseRepo);
    failingRepo.runInTransaction = async (work) => {
      return baseRepo.runInTransaction(async (uow) => {
        const failingUow = {
          findAccountById: uow.findAccountById.bind(uow),
          memberExistsInHousehold: uow.memberExistsInHousehold.bind(uow),
          financialTargetExistsInHousehold:
            uow.financialTargetExistsInHousehold.bind(uow),
          requireActiveFinancialTarget:
            uow.requireActiveFinancialTarget.bind(uow),
          applyFinancialTargetDeltas: uow.applyFinancialTargetDeltas.bind(uow),
          listInstrumentInvestments: uow.listInstrumentInvestments.bind(uow),
          findInvestmentById: uow.findInvestmentById.bind(uow),
          createInvestmentWithTransaction:
            uow.createInvestmentWithTransaction.bind(uow),
          deleteTransactionCascade: uow.deleteTransactionCascade.bind(uow),
          applyAccountBalanceDeltas: vi
            .fn()
            .mockRejectedValue(new Error("Simulated wallet debit failure")),
        };
        return work(failingUow);
      });
    };

    const useCase = new RecordInvestmentUseCase(failingRepo);

    await expect(
      useCase.execute(
        {
          householdId: owner.householdId,
          memberId: owner.memberId,
          role: "OWNER",
          allowedMenus: [...ALL_MENUS],
          visibleMemberIds: [owner.memberId],
          isCategoryRestricted: false,
          allowedCategoryIds: [],
        },
        {
          instrumentType: "STOCK",
          tickerOrName: "BMRI",
          action: "BUY",
          units: "10",
          unitPrice: Money.fromString("6000.00"),
          fee: Money.fromString("9000.00"),
          accountSourceId: rdn.id,
          accountDestId: null,
          financialTargetId: null,
          date: new Date("2026-03-10T00:00:00.000Z"),
          note: null,
        },
      ),
    ).rejects.toThrow("Simulated wallet debit failure");

    expect(
      await prisma.investment.count({ where: { householdId: owner.householdId } }),
    ).toBe(0);
    expect(
      await prisma.transaction.count({
        where: { householdId: owner.householdId },
      }),
    ).toBe(0);
    expect(
      (await prisma.account.findUnique({ where: { id: rdn.id } }))?.balance.toFixed(2),
    ).toBe("20000000.00");
  });

  it("enforces multi-tenant household_id isolation and granular wealth RBAC", async () => {
    const ownerA = await registerOwner("Household A", "a-wealth@example.com");
    const ownerB = await registerOwner("Household B", "b-wealth@example.com");

    const rdnA = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "RDN A",
              type: "BANK",
              isShared: true,
              balance: "20000000.00",
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const rdnB = (
      await (
        await accountsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/accounts",
            "POST",
            {
              name: "RDN B",
              type: "BANK",
              isShared: true,
              balance: "20000000.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    const invB = (
      await (
        await investmentsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/investments",
            "POST",
            {
              instrumentType: "STOCK",
              tickerOrName: "TLKM",
              action: "BUY",
              units: 5,
              unitPrice: "3500.00",
              accountSourceId: rdnB.id,
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    const mvB = (
      await (
        await marketValuesCreatePost(
          jsonRequest(
            "http://localhost/api/v1/asset-market-values",
            "POST",
            {
              instrumentType: "STOCK",
              tickerOrName: "TLKM",
              currentPrice: "3600.00",
            },
            ownerB.accessToken,
          ),
        )
      ).json()
    ).data;

    // 1. Multi-tenant isolation: Owner A cannot view/delete Household B's investment or market value
    expect(
      (
        await investmentGet(
          authGet(
            `http://localhost/api/v1/investments/${invB.investment.id}`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: invB.investment.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await investmentDelete(
          jsonRequest(
            `http://localhost/api/v1/investments/${invB.investment.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: invB.investment.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await marketValuePatch(
          jsonRequest(
            `http://localhost/api/v1/asset-market-values/${mvB.id}`,
            "PATCH",
            { currentPrice: "1.00" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: mvB.id }) },
        )
      ).status,
    ).toBe(404);

    // Owner A cannot fund an investment from Household B's account
    expect(
      (
        await investmentsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/investments",
            "POST",
            {
              instrumentType: "STOCK",
              tickerOrName: "BBCA",
              action: "BUY",
              units: 1,
              unitPrice: "10000.00",
              accountSourceId: rdnB.id,
            },
            ownerA.accessToken,
          ),
        )
      ).status,
    ).toBe(404);

    // 2. RBAC: Member without "wealth" menu gets 403 on investments & market values
    const childNoWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Child",
      email: "child-wealth@example.com",
      allowedMenus: ["transactions", "budgets"],
      visibleMemberIds: [],
    });

    expect(
      (
        await investmentsListGet(
          authGet("http://localhost/api/v1/investments", childNoWealth.accessToken),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await marketValuesListGet(
          authGet(
            "http://localhost/api/v1/asset-market-values",
            childNoWealth.accessToken,
          ),
        )
      ).status,
    ).toBe(403);

    // 3. Member visibility: Member with "wealth" menu but without ownerA visibility does not see ownerA's investment
    const ownerInvA = (
      await (
        await investmentsCreatePost(
          jsonRequest(
            "http://localhost/api/v1/investments",
            "POST",
            {
              instrumentType: "STOCK",
              tickerOrName: "BBCA",
              action: "BUY",
              units: 2,
              unitPrice: "10000.00",
              accountSourceId: rdnA.id,
            },
            ownerA.accessToken,
          ),
        )
      ).json()
    ).data;

    const relativeWithWealth = await createAndLoginMember(ownerA.accessToken, {
      name: "Relative",
      email: "rel-wealth@example.com",
      allowedMenus: ["wealth"],
      visibleMemberIds: [],
    });

    const relList = (
      await (
        await investmentsListGet(
          authGet(
            "http://localhost/api/v1/investments",
            relativeWithWealth.accessToken,
          ),
        )
      ).json()
    ).data;
    expect(relList.investments).toHaveLength(0);

    expect(
      (
        await investmentGet(
          authGet(
            `http://localhost/api/v1/investments/${ownerInvA.investment.id}`,
            relativeWithWealth.accessToken,
          ),
          { params: Promise.resolve({ id: ownerInvA.investment.id }) },
        )
      ).status,
    ).toBe(403);
  });
});
