import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "./lib/session";

// İyimser kontrol: giriş yapılmamışsa /login'e yönlendir.
// (Asıl yetki kontrolü her Server Action / Route Handler içinde tekrar yapılır.)
export async function proxy(request: NextRequest) {
  const ok = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, process.env.SESSION_SECRET);
  if (ok) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Yetkisiz" }, { status: 401 });
  }
  const url = new URL("/login", request.url);
  return NextResponse.redirect(url);
}

export const config = {
  // Giriş sayfası, cron, webhook ve statik dosyalar hariç her şey korumalı.
  matcher: ["/((?!login|api/cron|api/webhooks|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
