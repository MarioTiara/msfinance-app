import { GetMemberPermissionsUseCase } from "@/modules/identity/application/get-member-permissions.usecase";
import { UpdateMemberPermissionsUseCase } from "@/modules/identity/application/update-member-permissions.usecase";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { UpdateMemberPermissionsSchema } from "@/modules/identity/interface/member.dto";
import { errorResponse, ok } from "@/shared/http/response";

const getMemberPermissionsUseCase = new GetMemberPermissionsUseCase(
  identityRepository,
);
const updateMemberPermissionsUseCase = new UpdateMemberPermissionsUseCase(
  identityRepository,
);

interface MemberPermissionsRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: MemberPermissionsRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;

    const permissions = await getMemberPermissionsUseCase.execute(ctx, id);
    return ok(permissions);
  } catch (error) {
    return errorResponse(error);
  }
}

async function handleUpdatePermissions(
  request: Request,
  context: MemberPermissionsRouteContext,
) {
  try {
    const ctx = await requireTenantContext(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const dto = UpdateMemberPermissionsSchema.parse(body);

    const permissions = await updateMemberPermissionsUseCase.execute(
      ctx,
      id,
      dto,
    );
    return ok(permissions);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(
  request: Request,
  context: MemberPermissionsRouteContext,
) {
  return handleUpdatePermissions(request, context);
}

export async function PATCH(
  request: Request,
  context: MemberPermissionsRouteContext,
) {
  return handleUpdatePermissions(request, context);
}
