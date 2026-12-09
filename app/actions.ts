"use server";

import { cookies } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { audit, errorMessage, getSettings, type Settings } from "@/lib/data";
import { requireEnv } from "@/lib/env";
import { estimateUsd, getModel, MODELS, snapDuration } from "@/lib/higgsfield";
import * as A from "@/lib/audiences";
import * as meta from "@/lib/meta";
import * as P from "@/lib/pipeline";
import { createSessionToken, passwordMatches, SESSION_COOKIE, SESSION_DAYS } from "@/lib/session";
import { removePaths } from "@/lib/storage";
import { db } from "@/lib/supabase";

// Mesajları URL'de taşıyıp sayfada gösteriyoruz.
function back(path: string, kind: "msg" | "err", text: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(text.slice(0, 400))}`);
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string) => Number.parseInt(str(f, k), 10);
const num = (f: FormData, k: string) => Number.parseFloat(str(f, k).replace(",", "."));
const bool = (f: FormData, k: string) => f.get(k) === "on";

// ---------------------------------------------------------------------------
// Giriş / çıkış
// ---------------------------------------------------------------------------
export async function login(formData: FormData) {
  const secret = requireEnv("SESSION_SECRET");
  const ok = await passwordMatches(str(formData, "password"), requireEnv("ADMIN_PASSWORD"), secret);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1200)); // kaba kuvvet denemelerini yavaşlat
    redirect("/login?err=1");
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  redirect("/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------------------------------------------------------------------------
// Üretim
// ---------------------------------------------------------------------------
export async function generateNow(formData: FormData) {
  await requireAdmin();
  let id: string;
  try {
    id = await P.createGeneration({ trigger: "manual", actor: "admin", imageId: str(formData, "imageId") || undefined });
  } catch (e) {
    back(str(formData, "from") || "/", "err", errorMessage(e));
  }
  after(() => P.runGeneration(id, "admin"));
  back(`/content/${id}`, "msg", "Üretim başladı. Metinler yazılıyor, ardından video üretilecek (birkaç dakika sürebilir).");
}

export async function refreshStatus(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/";
  try {
    const r = await P.pollInProgress("admin");
    await P.resumePublications("admin");
    await P.resumePostPublications("admin");
    back(from, "msg", `Durum güncellendi (${r.checked} video kontrol edildi).`);
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
}

// ---------------------------------------------------------------------------
// Onay paneli
// ---------------------------------------------------------------------------
export async function approve(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const path = `/content/${id}`;
  try {
    await P.approveGeneration(id);
  } catch (e) {
    back(path, "err", errorMessage(e));
  }
  back(path, "msg", "Onaylandı. Artık paylaşabilir ve reklam kampanyası kurabilirsiniz.");
}

export async function reject(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  try {
    await P.rejectGeneration(id, str(formData, "note"));
  } catch (e) {
    back(`/content/${id}`, "err", errorMessage(e));
  }
  back(`/content/${id}`, "msg", "Reddedildi.");
}

export async function regenerate(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const note = str(formData, "note");
  if (!note) back(`/content/${id}`, "err", "Yeniden üretmek için ne değişmesi gerektiğini not olarak yazın.");
  let newId: string;
  try {
    newId = await P.regenerate(id, note);
  } catch (e) {
    back(`/content/${id}`, "err", errorMessage(e));
  }
  after(() => P.runGeneration(newId, "admin"));
  back(`/content/${newId}`, "msg", "Notunuzla yeniden üretim başladı.");
}

export async function saveTexts(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  try {
    await P.updateTexts(id, {
      caption: str(formData, "caption"),
      hashtags: str(formData, "hashtags")
        .split(/[\s,]+/)
        .map((h) => h.trim())
        .filter(Boolean)
        .map((h) => (h.startsWith("#") ? h : `#${h}`)),
      ad_primary_text: str(formData, "ad_primary_text"),
      ad_headline: str(formData, "ad_headline"),
      ad_description: str(formData, "ad_description"),
    });
  } catch (e) {
    back(`/content/${id}`, "err", errorMessage(e));
  }
  back(`/content/${id}`, "msg", "Metinler kaydedildi.");
}

// ---------------------------------------------------------------------------
// Yayın ve reklam (yalnızca onaylı içerik — kontrol pipeline içinde de yapılır)
// ---------------------------------------------------------------------------
export async function publish(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const platforms = (["instagram", "facebook"] as const).filter((p) => bool(formData, p));
  if (!platforms.length) back(`/content/${id}`, "err", "En az bir platform seçin.");
  let results: string[];
  try {
    results = await P.publishGeneration(id, [...platforms]);
  } catch (e) {
    back(`/content/${id}`, "err", errorMessage(e));
  }
  const hasError = results.some((r) => r.includes("HATA"));
  back(`/content/${id}`, hasError ? "err" : "msg", results.join(" · "));
}

export async function createAd(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const isPost = str(formData, "source") === "post";
  const path = isPost ? `/posts/${id}` : `/content/${id}`;
  const goals = ["reach", "profile", "video_views", "traffic"] as const;
  const goal = goals.find((g) => g === str(formData, "goal")) ?? "reach";
  const cap = int(formData, "frequency_cap");
  let adId: string;
  try {
    adId = await P.createAdDraft(isPost ? { kind: "post", id } : { kind: "generation", id }, {
      audienceIds: formData.getAll("audience").map(String).filter(Boolean),
      goal,
      daily_budget_try: int(formData, "daily_budget_try"),
      duration_days: int(formData, "duration_days"),
      frequency_cap: Number.isFinite(cap) && cap > 0 ? cap : null,
    });
  } catch (e) {
    back(path, "err", errorMessage(e));
  }
  back(`/campaigns/${adId}`, "msg", "Kampanya Meta'da DURAKLATILMIŞ olarak hazırlandı. Harcama başlamadı. Başlatmak için aşağıdan onay verin.");
}

export async function analyzeAd(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/campaigns";
  try {
    await P.analyzeAd(str(formData, "adId"));
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
  back(from, "msg", "Claude sonuçları yorumladı.");
}

// ---------------------------------------------------------------------------
// Kitleler
// ---------------------------------------------------------------------------
type R<T> = { ok: true; data: T } | { ok: false; error: string };
async function wrap<T>(fn: () => Promise<T>): Promise<R<T>> {
  await requireAdmin();
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function searchGeoAction(q: string) {
  return wrap(() => meta.searchGeo(q));
}
export async function searchInterestsAction(q: string) {
  return wrap(() => meta.searchInterests(q));
}
export async function suggestInterestsAction(names: string[]) {
  return wrap(() => meta.suggestInterests(names));
}
export async function browseAction(cls: "life_events" | "behaviors") {
  return wrap(() => meta.browseCategory(cls));
}
export async function estimateSpecAction(spec: unknown) {
  return wrap(() => A.estimateSpec(spec));
}
export async function saveAudienceAction(o: { id?: string; name: string; description: string; spec: unknown }) {
  return wrap(() => A.saveAudience(o));
}

export async function createPresetAction(formData: FormData) {
  await requireAdmin();
  const key = str(formData, "preset") as A.PresetKey;
  if (!(key in A.PRESETS)) back("/audiences", "err", "Bilinmeyen strateji.");
  try {
    await A.createPreset(key);
  } catch (e) {
    back("/audiences", "err", `${A.PRESETS[key].name}: ${errorMessage(e)}`);
  }
  back("/audiences", "msg", `"${A.PRESETS[key].name}" kitlesi oluşturuldu.`);
}

export async function toggleAudience(formData: FormData) {
  await requireAdmin();
  const { error } = await db().from("audiences").update({ active: bool(formData, "active") }).eq("id", str(formData, "id"));
  if (error) back("/audiences", "err", error.message);
  back("/audiences", "msg", "Kaydedildi.");
}

export async function deleteAudience(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const { data } = await db().from("ad_campaigns").select("id").contains("audience_ids", [id]).limit(1);
  if (data?.length) back("/audiences", "err", "Bu kitle bir kampanyada kullanılmış; silmek yerine pasif yapın.");
  const { error } = await db().from("audiences").delete().eq("id", id);
  if (error) back("/audiences", "err", error.message);
  back("/audiences", "msg", "Kitle silindi.");
}

export async function refreshAudienceEstimate(formData: FormData) {
  await requireAdmin();
  try {
    await A.estimateAudience(str(formData, "id"));
    await A.refreshCustomAudienceSizes();
  } catch (e) {
    back("/audiences", "err", errorMessage(e));
  }
  back("/audiences", "msg", "Kitle büyüklüğü güncellendi.");
}

export async function retryAd(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/campaigns";
  try {
    await P.buildPausedAd(str(formData, "adId"));
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
  back(from, "msg", "Reklam duraklatılmış olarak hazırlandı.");
}

export async function activateAd(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/campaigns";
  if (!bool(formData, "confirm")) back(from, "err", "Reklamı başlatmak için onay kutusunu işaretleyin.");
  try {
    await P.activateAd(str(formData, "adId"), int(formData, "total"));
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
  back(from, "msg", "Reklam başlatıldı.");
}

export async function pauseAd(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/campaigns";
  try {
    await P.pauseAd(str(formData, "adId"));
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
  back(from, "msg", "Reklam durduruldu.");
}

export async function refreshInsights(formData: FormData) {
  await requireAdmin();
  const from = str(formData, "from") || "/campaigns";
  try {
    await P.refreshAdInsights(str(formData, "adId"));
  } catch (e) {
    back(from, "err", errorMessage(e));
  }
  back(from, "msg", "Harcama bilgisi güncellendi.");
}

// ---------------------------------------------------------------------------
// Paylaşımlar (kendi yüklediğiniz fotoğraf/videolar)
// ---------------------------------------------------------------------------
export type UploadSlot = { id: string; path: string; uploadUrl: string; thumbPath: string | null; thumbUploadUrl: string | null };

/** Tarayıcı dosyayı doğrudan depolamaya yükleyebilsin diye tek kullanımlık bağlantı verir. */
export async function requestUpload(contentType: string, size: number): Promise<{ ok: true; slot: UploadSlot } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    return { ok: true, slot: await P.createUploadSlot({ contentType, size }) };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function finishUpload(o: {
  id: string;
  path: string;
  contentType: string;
  name: string;
  size: number;
  thumbPath: string | null;
  note: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    await P.registerPost(o);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function savePost(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  try {
    await P.savePostText(id, str(formData, "caption"), str(formData, "note"));
  } catch (e) {
    back(`/posts/${id}`, "err", errorMessage(e));
  }
  back(`/posts/${id}`, "msg", "Kaydedildi.");
}

export async function suggestPostCaption(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  try {
    // Önce notu kaydet ki Claude dikkate alsın
    await P.savePostText(id, str(formData, "caption"), str(formData, "note"));
    await P.suggestCaptionForPost(id);
  } catch (e) {
    back(`/posts/${id}`, "err", errorMessage(e));
  }
  back(`/posts/${id}`, "msg", "Claude yeni bir açıklama önerdi. Dilediğiniz gibi düzenleyebilirsiniz.");
}

export async function publishPost(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const platforms = (["instagram", "facebook"] as const).filter((p) => bool(formData, p));
  if (!platforms.length) back(`/posts/${id}`, "err", "En az bir platform seçin.");
  let results: string[];
  try {
    await P.savePostText(id, str(formData, "caption"), str(formData, "note")).catch(() => {});
    results = await P.approveAndPublishPost(id, [...platforms]);
  } catch (e) {
    back(`/posts/${id}`, "err", errorMessage(e));
  }
  back(`/posts/${id}`, results.some((r) => r.includes("HATA")) ? "err" : "msg", results.join(" · "));
}

export async function deletePost(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  try {
    await P.deletePost(id);
  } catch (e) {
    back(`/posts/${id}`, "err", errorMessage(e));
  }
  back("/posts", "msg", "Silindi.");
}

// ---------------------------------------------------------------------------
// Kütüphane
// ---------------------------------------------------------------------------
export async function updateImage(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const { error } = await db()
    .from("images")
    .update({
      active: bool(formData, "active"),
      notes: str(formData, "notes").slice(0, 500),
      tags: str(formData, "tags")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    })
    .eq("id", id);
  if (error) back("/library", "err", error.message);
  back("/library", "msg", "Görsel güncellendi.");
}

export async function deleteImage(formData: FormData) {
  await requireAdmin();
  const id = str(formData, "id");
  const { data } = await db().from("images").select("storage_path,vertical_path").eq("id", id).single();
  const { error } = await db().from("images").delete().eq("id", id);
  if (error) back("/library", "err", error.message);
  if (data) await removePaths([data.storage_path, data.vertical_path]);
  await audit("admin", "image.deleted", null, { id });
  back("/library", "msg", "Görsel silindi.");
}

// ---------------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------------
export async function saveSettings(formData: FormData) {
  await requireAdmin();
  const model = getModel(str(formData, "higgsfield_model"));
  const patch: Partial<Settings> = {
    auto_generation_enabled: bool(formData, "auto_generation_enabled"),
    generation_interval_days: int(formData, "generation_interval_days"),
    max_pending_approvals: int(formData, "max_pending_approvals"),
    max_regenerations: int(formData, "max_regenerations"),
    higgsfield_model: model.id,
    video_duration: snapDuration(model, int(formData, "video_duration")),
    video_audio: bool(formData, "video_audio"),
    brand_name: str(formData, "brand_name"),
    brand_description: str(formData, "brand_description"),
    brand_tone: str(formData, "brand_tone"),
    store_address: str(formData, "store_address"),
    store_lat: num(formData, "store_lat"),
    store_lng: num(formData, "store_lng"),
    store_phone: str(formData, "store_phone"),
    website_url: str(formData, "website_url"),
    fixed_cta: str(formData, "fixed_cta"),
    fixed_hashtags: str(formData, "fixed_hashtags"),
    publish_instagram: bool(formData, "publish_instagram"),
    publish_facebook: bool(formData, "publish_facebook"),
    label_ai_generated: bool(formData, "label_ai_generated"),
    max_daily_budget_try: int(formData, "max_daily_budget_try"),
    max_campaign_total_try: int(formData, "max_campaign_total_try"),
    max_campaign_days: int(formData, "max_campaign_days"),
    instagram_username: str(formData, "instagram_username").replace(/^@/, ""),
    frequency_cap_default: int(formData, "frequency_cap_default"),
    instagram_budget_share: int(formData, "instagram_budget_share"),
    updated_at: new Date().toISOString(),
  };
  if (patch.instagram_budget_share! < 0 || patch.instagram_budget_share! > 100) back("/settings", "err", "Instagram payı 0-100 arasında olmalı.");
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === "number" && !Number.isFinite(v)) back("/settings", "err", `Geçersiz sayı: ${k}`);
  }
  if (patch.website_url && !/^https:\/\//.test(patch.website_url)) back("/settings", "err", "Web sitesi adresi https:// ile başlamalı.");
  const { error } = await db().from("settings").update(patch).eq("id", 1);
  if (error) back("/settings", "err", error.message);
  await audit("admin", "settings.updated", null, { model: patch.higgsfield_model, interval: patch.generation_interval_days });
  back("/settings", "msg", "Ayarlar kaydedildi.");
}

/** Tüm modeller için hesabınıza özel tahmini maliyeti getirir (USD / video). */
export async function estimateModels(): Promise<{ id: string; usd: number | null; error?: string }[]> {
  await requireAdmin();
  const s = await getSettings();
  const { data } = await db().from("images").select("vertical_url").limit(1);
  const sampleImage = data?.[0]?.vertical_url ?? "https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg";
  return Promise.all(
    MODELS.map(async (m) => {
      try {
        const body = m.build({
          prompt: "Slow cinematic dolly-in on the product, soft daylight.",
          imageUrl: sampleImage,
          duration: snapDuration(m, s.video_duration),
          audio: m.supportsAudio && s.video_audio,
        });
        return { id: m.id, usd: await estimateUsd(m.id, body) };
      } catch (e) {
        return { id: m.id, usd: null, error: errorMessage(e).slice(0, 120) };
      }
    }),
  );
}
