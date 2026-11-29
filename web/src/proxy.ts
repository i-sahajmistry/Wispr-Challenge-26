import { NextResponse, type NextRequest } from "next/server";

// First run: a database with no shop can only do one thing, set itself up. Every page request is
// answered with a real HTTP redirect to /setup before anything is rendered (no JavaScript needed).
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/setup") return NextResponse.next();
  try {
    const res = await fetch(new URL("/api/shop", request.url), { cache: "no-store" });
    const { exists } = (await res.json()) as { exists: boolean };
    if (!exists) return NextResponse.redirect(new URL("/setup", request.url));
  } catch {
    // Can't tell (database busy): let the page render, its own guard handles the rest.
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/|api/|favicon.ico|.*\\..*).*)"] };
