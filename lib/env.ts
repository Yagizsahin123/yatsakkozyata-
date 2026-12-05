import "server-only";

/** Zorunlu bir ortam değişkenini okur; yoksa anlaşılır bir hata verir. */
export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`Eksik ayar: ${name} ortam değişkeni tanımlı değil (.env / Vercel ayarlarına ekleyin).`);
  }
  return v.trim();
}

export function optionalEnv(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

/** Panelin herkese açık adresi, örn. https://yatsan-panel.vercel.app (sonda / olmadan). */
export function appUrl(): string {
  return requireEnv("APP_URL").replace(/\/+$/, "");
}

/** Hangi entegrasyonlar yapılandırılmış? (Ayarlar sayfasında gösterilir.) */
export function integrationStatus() {
  const has = (...names: string[]) => names.every((n) => !!optionalEnv(n));
  return {
    supabase: has("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"),
    anthropic: has("ANTHROPIC_API_KEY"),
    higgsfield: has("HF_API_KEY_ID", "HF_API_KEY_SECRET"),
    higgsfieldWebhook: has("HF_WEBHOOK_SECRET"),
    telegram: has("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"),
    metaPublish: has("META_ACCESS_TOKEN", "META_PAGE_ID"),
    metaInstagram: has("META_ACCESS_TOKEN", "META_IG_USER_ID"),
    metaAds: has("META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID", "META_PAGE_ID"),
    cron: has("CRON_SECRET"),
    appUrl: has("APP_URL"),
  };
}
