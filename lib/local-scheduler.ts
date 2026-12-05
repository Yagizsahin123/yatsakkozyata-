// Yerel zamanlayıcı: panel bilgisayarınızda açık olduğu sürece çalışır.
//  - Her 5 dakikada bir: üretimdeki videoların durumunu ve bekleyen paylaşımları kontrol eder
//    (bilgisayarınıza dışarıdan webhook ulaşamadığı için).
//  - Her saat: "aralık doldu mu?" kontrolü yapar, dolduysa yeni video üretimini başlatır.
// İşleri, Vercel'deki ile aynı korumalı cron adresini çağırarak yapar.

const POLL_MS = 5 * 60 * 1000;
const FULL_MS = 60 * 60 * 1000;

type G = typeof globalThis & { __yatsanScheduler?: boolean };

async function call(mode: "poll" | "full") {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.warn("[zamanlayıcı] CRON_SECRET tanımlı değil; otomatik işler çalışmıyor.");
    return;
  }
  const port = process.env.PORT ?? "3000";
  const url = `http://127.0.0.1:${port}/api/cron/daily${mode === "poll" ? "?only=poll" : ""}`;
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (mode === "full" || !res.ok) console.log(`[zamanlayıcı] ${mode}:`, res.status, JSON.stringify(json));
  } catch (e) {
    console.warn(`[zamanlayıcı] ${mode} çağrısı başarısız:`, e instanceof Error ? e.message : e);
  }
}

export function startLocalScheduler() {
  const g = globalThis as G;
  if (g.__yatsanScheduler) return;
  g.__yatsanScheduler = true;
  console.log("[zamanlayıcı] Yerel zamanlayıcı açık (5 dk'da bir durum, saatte bir üretim kontrolü).");
  let busy = false;
  const run = async (mode: "poll" | "full") => {
    if (busy) return;
    busy = true;
    try {
      await call(mode);
    } finally {
      busy = false;
    }
  };
  setTimeout(() => run("full"), 30_000); // açılıştan 30 sn sonra ilk kontrol
  setInterval(() => run("poll"), POLL_MS);
  setInterval(() => run("full"), FULL_MS);
}
