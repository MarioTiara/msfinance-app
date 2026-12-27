import { GetMeUseCase } from "@/modules/identity/application/get-me.usecase";
import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { errorResponse, ok } from "@/shared/http/response";

const getMeUseCase = new GetMeUseCase(identityRepository);

export async function GET(request: Request) {
  try {
    const tenantContext = await requireTenantContext(request);
    const result = await getMeUseCase.execute(tenantContext);
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
