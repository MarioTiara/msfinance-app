import { DeactivateMemberUseCase } from "@/modules/identity/application/deactivate-member.usecase";
import { GetMemberUseCase } from "@/modules/identity/application/get-member.usecase";
import { UpdateMemberUseCase } from "@/modules/identity/application/update-member.usecase";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { UpdateMemberSchema } from "@/modules/identity/interface/member.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getMemberUseCase = new GetMemberUseCase(identityRepository);
const updateMemberUseCase = new UpdateMemberUseCase(identityRepository);
const deactivateMemberUseCase = new DeactivateMemberUseCase(identityRepository);

interface MemberRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: MemberRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const member = await getMemberUseCase.execute(ctx, id);
    return ok(member);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: MemberRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateMemberSchema.parse(body);

    const member = await updateMemberUseCase.execute(ctx, id, dto);
    return ok(member);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: MemberRouteContext) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const member = await deactivateMemberUseCase.execute(ctx, id);
    return ok(member);
  } catch (error) {
    return errorResponse(error);
  }
}
