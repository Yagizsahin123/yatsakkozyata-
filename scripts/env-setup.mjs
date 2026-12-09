// Ayar dosyası (.env.local) yardımcısı — baslat.bat / baslat.command her açılışta çalıştırır.
//  - Dosya yoksa .env.example'dan oluşturur, gizli değerleri (SESSION_SECRET, CRON_SECRET) otomatik üretir.
//  - Zorunlu alanlar boşsa hangilerinin eksik olduğunu söyler.
// Çıkış kodu: 0 = hazır, 2 = dosyanın doldurulması gerekiyor, 1 = hata.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = ".env.local";
const random = () => randomBytes(32).toString("base64url");
let created = false;

try {
  if (!existsSync(FILE)) {
    if (!existsSync(".env.example")) throw new Error(".env.example bulunamadı. Klasörün tamamını indirdiğinizden emin olun.");
    writeFileSync(FILE, readFileSync(".env.example", "utf8"));
    created = true;
  }

  let text = readFileSync(FILE, "utf8").replace(/^﻿/, "");
  const get = (k) => text.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim() ?? "";
  const set = (k, v) => {
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.trimEnd()}\n${k}=${v}\n`;
  };

  // Otomatik doldurulabilenler
  for (const k of ["SESSION_SECRET", "CRON_SECRET"]) if (!get(k)) set(k, random());
  if (!get("APP_URL")) set("APP_URL", "http://localhost:3000");
  // Sık yapılan hata: Supabase adresinin sonuna /rest/v1/ eklemek
  const url = get("SUPABASE_URL");
  if (url && /\/rest\/v1\/?$|\/$/.test(url)) set("SUPABASE_URL", url.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, ""));
  writeFileSync(FILE, text);

  const missing = [];
  if (!get("ADMIN_PASSWORD")) missing.push("ADMIN_PASSWORD  (panel giriş şifreniz — siz belirleyin)");
  if (!get("SUPABASE_URL") || get("SUPABASE_URL").includes("xxxxxxxx")) missing.push("SUPABASE_URL  (https://....supabase.co)");
  if (!get("SUPABASE_SERVICE_ROLE_KEY")) missing.push("SUPABASE_SERVICE_ROLE_KEY  (sb_secret_... ile başlayan anahtar)");

  if (created) console.log("\nAyar dosyası (.env.local) oluşturuldu; gizli değerler otomatik üretildi.");
  if (missing.length) {
    console.log("\nŞu satırları doldurmanız gerekiyor (= işaretinden sonra, boşluk bırakmadan):");
    for (const m of missing) console.log("  - " + m);
    console.log("\nNot Defteri açılıyor. Doldurup KAYDEDİN (Ctrl+S), sonra başlatma dosyasını tekrar çalıştırın.\n");
    process.exit(2);
  }
  console.log("Ayarlar hazır.");
  process.exit(0);
} catch (e) {
  console.error("Ayar dosyası hatası:", e instanceof Error ? e.message : e);
  process.exit(1);
}
