import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/session";

// Gate for the whole app: no valid session cookie means the login page
// (or a 401 for API calls). The chat route checks the cookie again itself.
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // The admin area has its own code gate (ADMIN_CODE), independent of the chat
  // login, so it bypasses the portal session check here.
  const portalExempt =
    pathname === "/login" ||
    pathname === "/api/login" ||
    pathname === "/admin" ||
    pathname.startsWith("/api/admin/");

  const signedIn = await isValidSessionToken(
    request.cookies.get(SESSION_COOKIE)?.value,
  );

  if (pathname === "/login" && signedIn) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (portalExempt || signedIn) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
