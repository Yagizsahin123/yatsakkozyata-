import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySessionToken } from "./session";

export async function isLoggedIn(): Promise<boolean> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySessionToken(token, process.env.SESSION_SECRET);
}

/** Her Server Action ve korumalı Route Handler'ın başında çağrılır. */
export async function requireAdmin(): Promise<void> {
  if (!(await isLoggedIn())) redirect("/login");
}
