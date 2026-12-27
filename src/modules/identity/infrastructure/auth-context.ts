import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import {
  resolveTenantContext,
  type TenantContext,
} from "@/shared/auth/tenant-context";

export async function requireTenantContext(
  request: Request,
): Promise<TenantContext> {
  return resolveTenantContext(request, identityRepository);
}
