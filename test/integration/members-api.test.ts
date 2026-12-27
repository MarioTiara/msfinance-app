import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import {
  GET as memberPermissionsGet,
  PATCH as memberPermissionsPatch,
  PUT as memberPermissionsPut,
} from "@/app/api/v1/members/[id]/permissions/route";
import {
  DELETE as memberDelete,
  GET as memberGet,
  PATCH as memberPatch,
} from "@/app/api/v1/members/[id]/route";
import {
  GET as membersListGet,
  POST as membersCreatePost,
} from "@/app/api/v1/members/route";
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

async function registerHousehold(
  householdName: string,
  name: string,
  email: string,
  password = "Password123!",
): Promise<{
  accessToken: string;
  householdId: string;
  memberId: string;
}> {
  const res = await registerPost(
    jsonRequest("http://localhost/api/v1/auth/register", "POST", {
      householdName,
      name,
      email,
      password,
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

async function loginMember(email: string, password: string): Promise<string> {
  const res = await loginPost(
    jsonRequest("http://localhost/api/v1/auth/login", "POST", {
      email,
      password,
    }),
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.data.accessToken;
}

describe("Family Members & Granular Authorization API (integration)", () => {
  beforeEach(async () => {
    await prisma.household.deleteMany();
  });

  afterAll(async () => {
    await prisma.household.deleteMany();
    await prisma.$disconnect();
  });

  it("enforces Owner-only member CRUD and allows created members to authenticate", async () => {
    const owner = await registerHousehold(
      "Keluarga Pratama",
      "Mario",
      "mario@example.com",
    );

    // Owner creates Spouse and Child
    const createSpouseRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Sinta",
          email: "sinta@example.com",
          password: "SpousePassword1!",
          allowedMenus: ["dashboard", "transactions", "budgets"],
          visibleMemberIds: [owner.memberId],
        },
        owner.accessToken,
      ),
    );
    expect(createSpouseRes.status).toBe(201);
    const spouseBody = await createSpouseRes.json();
    expect(spouseBody.success).toBe(true);
    expect(spouseBody.data.role).toBe("MEMBER");
    expect(spouseBody.data.householdId).toBe(owner.householdId);
    expect(spouseBody.data.permissions.allowedMenus).toEqual([
      "dashboard",
      "transactions",
      "budgets",
    ]);
    expect(spouseBody.data.permissions.visibleMemberIds).toEqual(
      expect.arrayContaining([spouseBody.data.id, owner.memberId]),
    );

    const spouseToken = await loginMember("sinta@example.com", "SpousePassword1!");

    // Non-owner MEMBER is blocked from all Owner-only endpoints
    const memberCreateAttempt = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Unauthorized Member",
          email: "unauth@example.com",
          password: "Password123!",
        },
        spouseToken,
      ),
    );
    expect(memberCreateAttempt.status).toBe(403);
    expect((await memberCreateAttempt.json()).error.code).toBe("OWNER_REQUIRED");

    const memberPatchAttempt = await memberPatch(
      jsonRequest(
        `http://localhost/api/v1/members/${owner.memberId}`,
        "PATCH",
        { name: "Hacked" },
        spouseToken,
      ),
      { params: Promise.resolve({ id: owner.memberId }) },
    );
    expect(memberPatchAttempt.status).toBe(403);
    expect((await memberPatchAttempt.json()).error.code).toBe("OWNER_REQUIRED");

    const memberDeleteAttempt = await memberDelete(
      jsonRequest(
        `http://localhost/api/v1/members/${owner.memberId}`,
        "DELETE",
        undefined,
        spouseToken,
      ),
      { params: Promise.resolve({ id: owner.memberId }) },
    );
    expect(memberDeleteAttempt.status).toBe(403);

    const memberPermUpdateAttempt = await memberPermissionsPut(
      jsonRequest(
        `http://localhost/api/v1/members/${spouseBody.data.id}/permissions`,
        "PUT",
        {
          allowedMenus: ["dashboard", "settings"],
          visibleMemberIds: [owner.memberId],
        },
        spouseToken,
      ),
      { params: Promise.resolve({ id: spouseBody.data.id }) },
    );
    expect(memberPermUpdateAttempt.status).toBe(403);
    expect((await memberPermUpdateAttempt.json()).error.code).toBe(
      "OWNER_REQUIRED",
    );

    // Owner cannot deactivate self
    const selfDeactivateRes = await memberDelete(
      jsonRequest(
        `http://localhost/api/v1/members/${owner.memberId}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: owner.memberId }) },
    );
    expect(selfDeactivateRes.status).toBe(400);
    expect((await selfDeactivateRes.json()).error.code).toBe(
      "CANNOT_DEACTIVATE_SELF",
    );
  });

  it("enforces Menu-Level Permissions (allowed_menus) and Member-Level Visibility (visible_member_ids)", async () => {
    const owner = await registerHousehold(
      "Keluarga RBAC",
      "Ayah",
      "ayah@example.com",
    );

    const spouseRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Ibu",
          email: "ibu@example.com",
          password: "Password123!",
          allowedMenus: ["dashboard", "transactions"],
          visibleMemberIds: [owner.memberId],
        },
        owner.accessToken,
      ),
    );
    const spouse = (await spouseRes.json()).data;

    const childRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Anak",
          email: "anak@example.com",
          password: "Password123!",
          allowedMenus: ["transactions"],
          visibleMemberIds: [],
        },
        owner.accessToken,
      ),
    );
    const child = (await childRes.json()).data;

    const spouseToken = await loginMember("ibu@example.com", "Password123!");
    const childToken = await loginMember("anak@example.com", "Password123!");

    // Child without "settings" menu is blocked from GET /api/v1/members
    const childListAttempt = await membersListGet(
      authGet("http://localhost/api/v1/members", childToken),
    );
    expect(childListAttempt.status).toBe(403);
    expect((await childListAttempt.json()).error.code).toBe(
      "MENU_ACCESS_DENIED",
    );

    // Owner updates Spouse to grant "settings" menu, visible only to Owner + Spouse (NOT Child)
    const updateSpousePermRes = await memberPermissionsPut(
      jsonRequest(
        `http://localhost/api/v1/members/${spouse.id}/permissions`,
        "PUT",
        {
          allowedMenus: ["dashboard", "transactions", "settings"],
          visibleMemberIds: [owner.memberId],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: spouse.id }) },
    );
    expect(updateSpousePermRes.status).toBe(200);
    const updatedPerm = (await updateSpousePermRes.json()).data;
    expect(updatedPerm.allowedMenus).toEqual([
      "dashboard",
      "transactions",
      "settings",
    ]);
    expect(updatedPerm.visibleMemberIds).toEqual(
      expect.arrayContaining([spouse.id, owner.memberId]),
    );

    // Spouse can now read GET /api/v1/members, but ONLY sees Owner + Spouse (Child is hidden!)
    const spouseListRes = await membersListGet(
      authGet("http://localhost/api/v1/members", spouseToken),
    );
    expect(spouseListRes.status).toBe(200);
    const spouseVisibleMembers: Array<{ id: string }> = (
      await spouseListRes.json()
    ).data;
    const spouseVisibleIds = spouseVisibleMembers.map((m) => m.id);
    expect(spouseVisibleIds).toHaveLength(2);
    expect(spouseVisibleIds).toContain(owner.memberId);
    expect(spouseVisibleIds).toContain(spouse.id);
    expect(spouseVisibleIds).not.toContain(child.id);

    // Direct GET on Child by Spouse is denied by visibility guard
    const spouseGetChildRes = await memberGet(
      authGet(`http://localhost/api/v1/members/${child.id}`, spouseToken),
      { params: Promise.resolve({ id: child.id }) },
    );
    expect(spouseGetChildRes.status).toBe(403);
    expect((await spouseGetChildRes.json()).error.code).toBe(
      "MEMBER_VISIBILITY_DENIED",
    );

    // PATCH permissions narrows Spouse visibility to self only
    const narrowPermRes = await memberPermissionsPatch(
      jsonRequest(
        `http://localhost/api/v1/members/${spouse.id}/permissions`,
        "PATCH",
        {
          allowedMenus: ["settings"],
          visibleMemberIds: [],
        },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: spouse.id }) },
    );
    expect(narrowPermRes.status).toBe(200);

    const spouseNarrowList = await membersListGet(
      authGet("http://localhost/api/v1/members", spouseToken),
    );
    expect(spouseNarrowList.status).toBe(200);
    const narrowIds = (await spouseNarrowList.json()).data.map(
      (m: { id: string }) => m.id,
    );
    expect(narrowIds).toEqual([spouse.id]);

    // Owner always sees all 3 household members
    const ownerListRes = await membersListGet(
      authGet("http://localhost/api/v1/members", owner.accessToken),
    );
    expect(ownerListRes.status).toBe(200);
    const ownerListIds = (await ownerListRes.json()).data.map(
      (m: { id: string }) => m.id,
    );
    expect(ownerListIds).toHaveLength(3);

    // Owner updates Child profile & deactivates Child -> Child's token is immediately rejected
    const patchChildRes = await memberPatch(
      jsonRequest(
        `http://localhost/api/v1/members/${child.id}`,
        "PATCH",
        { name: "Anak Pertama" },
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: child.id }) },
    );
    expect(patchChildRes.status).toBe(200);
    expect((await patchChildRes.json()).data.name).toBe("Anak Pertama");

    const deactivateChildRes = await memberDelete(
      jsonRequest(
        `http://localhost/api/v1/members/${child.id}`,
        "DELETE",
        undefined,
        owner.accessToken,
      ),
      { params: Promise.resolve({ id: child.id }) },
    );
    expect(deactivateChildRes.status).toBe(200);
    expect((await deactivateChildRes.json()).data.isActive).toBe(false);

    const deactivatedMeRes = await meGet(
      authGet("http://localhost/api/v1/auth/me", childToken),
    );
    expect(deactivatedMeRes.status).toBe(401);

    // Active-only list excludes deactivated Child; includeInactive=true returns Child
    const activeOnlyRes = await membersListGet(
      authGet("http://localhost/api/v1/members", owner.accessToken),
    );
    expect((await activeOnlyRes.json()).data).toHaveLength(2);

    const withInactiveRes = await membersListGet(
      authGet(
        "http://localhost/api/v1/members?includeInactive=true",
        owner.accessToken,
      ),
    );
    expect((await withInactiveRes.json()).data).toHaveLength(3);
  });

  it("enforces strict cross-tenant isolation across households on all member & permission endpoints", async () => {
    const ownerA = await registerHousehold(
      "Household A",
      "Owner A",
      "owner-a@example.com",
    );
    const ownerB = await registerHousehold(
      "Household B",
      "Owner B",
      "owner-b@example.com",
    );

    const memberARes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Member A",
          email: "member-a@example.com",
          password: "Password123!",
        },
        ownerA.accessToken,
      ),
    );
    const memberA = (await memberARes.json()).data;

    const memberBRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Member B",
          email: "member-b@example.com",
          password: "Password123!",
        },
        ownerB.accessToken,
      ),
    );
    const memberB = (await memberBRes.json()).data;

    // Owner A cannot read, update, deactivate, or edit permissions of Member B
    expect(
      (
        await memberGet(
          authGet(`http://localhost/api/v1/members/${memberB.id}`, ownerA.accessToken),
          { params: Promise.resolve({ id: memberB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await memberPatch(
          jsonRequest(
            `http://localhost/api/v1/members/${memberB.id}`,
            "PATCH",
            { name: "Tampered" },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: memberB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await memberDelete(
          jsonRequest(
            `http://localhost/api/v1/members/${memberB.id}`,
            "DELETE",
            undefined,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: memberB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await memberPermissionsGet(
          authGet(
            `http://localhost/api/v1/members/${memberB.id}/permissions`,
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: memberB.id }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await memberPermissionsPut(
          jsonRequest(
            `http://localhost/api/v1/members/${memberB.id}/permissions`,
            "PUT",
            {
              allowedMenus: ["transactions"],
              visibleMemberIds: [],
            },
            ownerA.accessToken,
          ),
          { params: Promise.resolve({ id: memberB.id }) },
        )
      ).status,
    ).toBe(404);

    // Owner A cannot inject Member B's ID into Member A's visibleMemberIds
    const injectPermRes = await memberPermissionsPut(
      jsonRequest(
        `http://localhost/api/v1/members/${memberA.id}/permissions`,
        "PUT",
        {
          allowedMenus: ["transactions"],
          visibleMemberIds: [memberB.id],
        },
        ownerA.accessToken,
      ),
      { params: Promise.resolve({ id: memberA.id }) },
    );
    expect(injectPermRes.status).toBe(400);
    expect((await injectPermRes.json()).error.code).toBe(
      "INVALID_VISIBLE_MEMBERS",
    );

    // Owner A cannot create a member with Household B's member in visibleMemberIds
    const injectCreateRes = await membersCreatePost(
      jsonRequest(
        "http://localhost/api/v1/members",
        "POST",
        {
          name: "Member A2",
          email: "member-a2@example.com",
          password: "Password123!",
          visibleMemberIds: [memberB.id],
        },
        ownerA.accessToken,
      ),
    );
    expect(injectCreateRes.status).toBe(400);
    expect((await injectCreateRes.json()).error.code).toBe(
      "INVALID_VISIBLE_MEMBERS",
    );

    // Owner A's member list only returns Household A members
    const listARes = await membersListGet(
      authGet("http://localhost/api/v1/members", ownerA.accessToken),
    );
    const listAIds = (await listARes.json()).data.map(
      (m: { id: string }) => m.id,
    );
    expect(listAIds).toEqual(
      expect.arrayContaining([ownerA.memberId, memberA.id]),
    );
    expect(listAIds).not.toContain(ownerB.memberId);
    expect(listAIds).not.toContain(memberB.id);
  });
});
