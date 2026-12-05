import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "./env";

let client: SupabaseClient | null = null;

/**
 * Sunucu tarafı Supabase istemcisi (service_role). Tarayıcıya ASLA gönderilmez.
 * Tablolarda RLS açık ve politika yok; erişim yalnızca bu istemciyle mümkündür.
 */
export function db(): SupabaseClient {
  if (!client) {
    client = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export const MEDIA_BUCKET = "media";

/** Bir Supabase sorgu sonucundaki hatayı fırlatır, veriyi döndürür. */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  if (res.data === null) throw new Error(`${what}: kayıt bulunamadı`);
  return res.data;
}
