import { NextRequest, NextResponse } from "next/server";

// Reached without a session: sign-in, first run, and the password links.
const publicPaths = new Set([
  "/",
  "/login",
  "/setup",
  "/forgot-password",
  "/reset-password",
]);

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname.replace(/\/$/, "") || "/";
  if (publicPaths.has(pathname) || pathname.startsWith("/portal/"))
    return NextResponse.next();
  if (
    !request.cookies.get("access_token") &&
    !request.cookies.get("refresh_token")
  ) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
