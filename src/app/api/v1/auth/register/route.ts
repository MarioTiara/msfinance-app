import { RegisterHouseholdUseCase } from "@/modules/identity/application/register-household.usecase";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { RegisterHouseholdSchema } from "@/modules/identity/interface/auth.dto";
import {
  AUTH_COOKIE_NAME,
  buildSessionCookieOptions,
} from "@/shared/auth/jwt";
import { created, errorResponse } from "@/shared/http/response";

const registerHouseholdUseCase = new RegisterHouseholdUseCase(
  identityRepository,
);

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    const dto = RegisterHouseholdSchema.parse(body);
    const result = await registerHouseholdUseCase.execute(dto);

    const response = created(result);
    response.cookies.set(
      AUTH_COOKIE_NAME,
      result.accessToken,
      buildSessionCookieOptions(),
    );

    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
