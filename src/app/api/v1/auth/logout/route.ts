import {
  AUTH_COOKIE_NAME,
  clearSessionCookieOptions,
} from "@/shared/auth/jwt";
import { errorResponse, ok } from "@/shared/http/response";

export async function POST() {
  try {
    const response = ok({ loggedOut: true });
    response.cookies.set(AUTH_COOKIE_NAME, "", clearSessionCookieOptions());
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
