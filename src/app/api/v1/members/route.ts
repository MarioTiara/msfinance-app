import { CreateMemberUseCase } from "@/modules/identity/application/create-member.usecase";
import { ListMembersUseCase } from "@/modules/identity/application/list-members.usecase";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import {
  CreateMemberSchema,
  ListMembersQuerySchema,
} from "@/modules/identity/interface/member.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listMembersUseCase = new ListMembersUseCase(identityRepository);
const createMemberUseCase = new CreateMemberUseCase(identityRepository);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListMembersQuerySchema.parse({
      includeInactive: url.searchParams.get("includeInactive") ?? undefined,
    });

    const members = await listMembersUseCase.execute(ctx, query);
    return ok(members);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = CreateMemberSchema.parse(body);

    const member = await createMemberUseCase.execute(ctx, dto);
    return created(member);
  } catch (error) {
    return errorResponse(error);
  }
}
