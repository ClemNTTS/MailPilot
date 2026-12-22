import { NextRequest, NextResponse } from "next/server";

const publicPaths = new Set(["/", "/login", "/setup"]);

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
