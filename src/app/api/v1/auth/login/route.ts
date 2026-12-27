import { LoginUseCase } from "@/modules/identity/application/login.usecase";
import { identityRepository } from "@/modules/identity/infrastructure/prisma-identity.repository";
import { LoginSchema } from "@/modules/identity/interface/auth.dto";
import {
  AUTH_COOKIE_NAME,
  buildSessionCookieOptions,
} from "@/shared/auth/jwt";
import { errorResponse, ok } from "@/shared/http/response";

const loginUseCase = new LoginUseCase(identityRepository);

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    const dto = LoginSchema.parse(body);
    const result = await loginUseCase.execute(dto);

    const response = ok(result);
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
