import "server-only";
import { optionalEnv, requireEnv } from "./env";

// Kaynak: developers.facebook.com (Aralık 2026'da kontrol edildi; güncel sürüm v27.0)
//  Instagram Reels : POST /{ig_id}/media (media_type=REELS, video_url) → GET /{container}?fields=status_code
//                    → POST /{ig_id}/media_publish (creation_id)
//  Facebook Reels  : POST /{page_id}/video_reels (upload_phase=start) → POST rupload.facebook.com/video-upload/{v}/{video_id}
//                    (file_url başlığı) → POST /{page_id}/video_reels (upload_phase=finish, video_state=PUBLISHED)
//  Reklam          : /act_{id}/advideos → /campaigns → /adsets → /adcreatives → /ads  (hepsi PAUSED oluşturulur)

const VERSION = () => optionalEnv("META_API_VERSION") ?? "v27.0";
const GRAPH = () => `https://graph.facebook.com/${VERSION()}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type GraphError = { error?: { message?: string; error_user_msg?: string; error_user_title?: string; code?: number } };

function token(): string {
  return requireEnv("META_ACCESS_TOKEN");
}

async function graph<T = Record<string, unknown>>(
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown> = {},
  opts: { accessToken?: string; idempotencyKey?: string } = {},
): Promise<T> {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    p.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  p.set("access_token", opts.accessToken ?? token());
  const url = `${GRAPH()}/${path.replace(/^\//, "")}`;
  const headers: Record<string, string> = {};
  if (opts.idempotencyKey) headers["X-Client-Idempotent-Key"] = opts.idempotencyKey;
  const res =
    method === "GET"
      ? await fetch(`${url}?${p.toString()}`, { headers, cache: "no-store" })
      : await fetch(url, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
          body: p.toString(),
          cache: "no-store",
        });
  const json = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || json.error) {
    const e = json.error;
    const msg = e?.error_user_msg || e?.message || `HTTP ${res.status}`;
    throw new Error(`Meta: ${msg}${e?.code ? ` (kod ${e.code})` : ""}`);
  }
  return json;
}

// ---------------------------------------------------------------------------
// Sayfa erişim anahtarı (System User anahtarından türetilir)
// ---------------------------------------------------------------------------
let cachedPageToken: string | null = null;
async function pageToken(): Promise<string> {
  const explicit = optionalEnv("META_PAGE_ACCESS_TOKEN");
  if (explicit) return explicit;
  if (cachedPageToken) return cachedPageToken;
  const r = await graph<{ access_token?: string }>("GET", requireEnv("META_PAGE_ID"), { fields: "access_token" });
  if (!r.access_token) throw new Error("Meta: Sayfa erişim anahtarı alınamadı (Sayfa izinlerini kontrol edin).");
  cachedPageToken = r.access_token;
  return cachedPageToken;
}

// ---------------------------------------------------------------------------
// Instagram Reels
// ---------------------------------------------------------------------------
export async function igCreateReelContainer(o: { videoUrl: string; caption: string; aiLabel: boolean }): Promise<string> {
  const r = await graph<{ id: string }>(
    "POST",
    `${requireEnv("META_IG_USER_ID")}/media`,
    {
      media_type: "REELS",
      video_url: o.videoUrl,
      caption: o.caption,
      share_to_feed: true,
      is_ai_generated: o.aiLabel ? true : undefined,
    },
    { accessToken: await pageToken() },
  );
  return r.id;
}

export type IgContainerStatus = "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED";

export async function igContainerStatus(containerId: string): Promise<IgContainerStatus> {
  const r = await graph<{ status_code: IgContainerStatus }>("GET", containerId, { fields: "status_code" }, {
    accessToken: await pageToken(),
  });
  return r.status_code;
}

/** Konteyner hazır olana kadar bekler (en fazla timeoutMs). Hazır değilse null döner. */
export async function igWaitContainer(containerId: string, timeoutMs: number): Promise<IgContainerStatus | null> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const s = await igContainerStatus(containerId);
    if (s !== "IN_PROGRESS") return s;
    await sleep(6000);
  }
  return null;
}

export async function igPublishContainer(containerId: string): Promise<{ mediaId: string; permalink: string | null }> {
  const tok = await pageToken();
  const r = await graph<{ id: string }>("POST", `${requireEnv("META_IG_USER_ID")}/media_publish`, { creation_id: containerId }, {
    accessToken: tok,
  });
  let permalink: string | null = null;
  try {
    permalink = (await graph<{ permalink?: string }>("GET", r.id, { fields: "permalink" }, { accessToken: tok })).permalink ?? null;
  } catch {
    /* bağlantı alınamazsa sorun değil */
  }
  return { mediaId: r.id, permalink };
}

// ---------------------------------------------------------------------------
// Facebook Sayfası Reels
// ---------------------------------------------------------------------------
export async function fbPublishReel(o: { videoUrl: string; description: string }): Promise<string> {
  const pageId = requireEnv("META_PAGE_ID");
  const tok = await pageToken();
  const start = await graph<{ video_id: string }>("POST", `${pageId}/video_reels`, { upload_phase: "start" }, { accessToken: tok });

  const up = await fetch(`https://rupload.facebook.com/video-upload/${VERSION()}/${start.video_id}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${tok}`, file_url: o.videoUrl },
    cache: "no-store",
  });
  const upJson = (await up.json().catch(() => ({}))) as { success?: boolean } & GraphError;
  if (!up.ok || !upJson.success) {
    throw new Error(`Meta: Facebook video yüklemesi başarısız (${upJson.error?.message ?? up.status})`);
  }

  await graph(
    "POST",
    `${pageId}/video_reels`,
    { video_id: start.video_id, upload_phase: "finish", video_state: "PUBLISHED", description: o.description },
    { accessToken: tok },
  );
  return start.video_id;
}

export async function fbVideoStatus(videoId: string): Promise<{ status: string; permalink: string | null; error?: string }> {
  const r = await graph<{
    status?: { video_status?: string; processing_phase?: { error?: { message?: string } }; publishing_phase?: { error?: { message?: string } } };
    permalink_url?: string;
  }>("GET", videoId, { fields: "status,permalink_url" }, { accessToken: await pageToken() });
  const err = r.status?.processing_phase?.error?.message || r.status?.publishing_phase?.error?.message;
  return {
    status: r.status?.video_status ?? "unknown",
    permalink: r.permalink_url ? `https://www.facebook.com${r.permalink_url}` : null,
    error: err,
  };
}

// ---------------------------------------------------------------------------
// Reklamlar
// ---------------------------------------------------------------------------
const act = () => {
  const id = requireEnv("META_AD_ACCOUNT_ID").replace(/^act_/, "");
  return `act_${id}`;
};

// Meta bütçeleri hesabın para biriminin en küçük biriminde ister (TRY → kuruş).
const ZERO_DECIMAL = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
export function toMinorUnits(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(amount) : Math.round(amount * 100);
}

export async function adAccountCurrency(): Promise<string> {
  const r = await graph<{ currency: string }>("GET", act(), { fields: "currency" });
  return r.currency;
}

export async function uploadAdVideo(fileUrl: string, name: string): Promise<string> {
  const r = await graph<{ id: string }>("POST", `${act()}/advideos`, { file_url: fileUrl, name });
  return r.id;
}

export async function waitAdVideoReady(videoId: string, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await graph<{ status?: { video_status?: string } }>("GET", videoId, { fields: "status" });
    const s = r.status?.video_status;
    if (s === "ready") return true;
    if (s === "error") throw new Error("Meta: Reklam videosu işlenemedi.");
    await sleep(5000);
  }
  return false;
}

export type AdPlan = {
  name: string;
  objective: "awareness" | "traffic";
  dailyBudgetMinor: number;
  endTime: Date;
  lat: number;
  lng: number;
  radiusKm: number;
  ageMin: number;
  ageMax: number;
  gender: "all" | "female" | "male";
  videoId: string;
  thumbnailUrl: string;
  primaryText: string;
  headline: string;
  link?: string;
  idempotencyBase: string;
};

/** Kampanya + reklam seti + kreatif + reklam oluşturur. HEPSİ PAUSED (harcama yok). */
export async function createPausedAd(p: AdPlan): Promise<{ campaignId: string; adsetId: string; creativeId: string; adId: string }> {
  const isTraffic = p.objective === "traffic";
  if (isTraffic && !p.link) throw new Error("Trafik hedefi için Ayarlar'da web sitesi adresi gerekli.");

  const campaign = await graph<{ id: string }>(
    "POST",
    `${act()}/campaigns`,
    {
      name: p.name,
      objective: isTraffic ? "OUTCOME_TRAFFIC" : "OUTCOME_AWARENESS",
      status: "PAUSED",
      special_ad_categories: [],
      is_adset_budget_sharing_enabled: false,
    },
    { idempotencyKey: `${p.idempotencyBase}-c` },
  );

  const targeting: Record<string, unknown> = {
    geo_locations: {
      custom_locations: [{ latitude: p.lat, longitude: p.lng, radius: p.radiusKm, distance_unit: "kilometer" }],
      location_types: ["home", "recent"],
    },
    age_min: p.ageMin,
    age_max: p.ageMax,
    publisher_platforms: ["facebook", "instagram"],
    // Seçtiğiniz hedeflemeye sadık kalınsın (Advantage+ kitle genişletmesi kapalı).
    targeting_automation: { advantage_audience: 0 },
  };
  if (p.gender === "male") targeting.genders = [1];
  if (p.gender === "female") targeting.genders = [2];

  const adset = await graph<{ id: string }>(
    "POST",
    `${act()}/adsets`,
    {
      name: `${p.name} – Reklam seti`,
      campaign_id: campaign.id,
      daily_budget: p.dailyBudgetMinor,
      billing_event: "IMPRESSIONS",
      optimization_goal: isTraffic ? "LINK_CLICKS" : "REACH",
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      destination_type: isTraffic ? "WEBSITE" : undefined,
      start_time: Math.floor(Date.now() / 1000),
      end_time: Math.floor(p.endTime.getTime() / 1000),
      targeting,
      status: "PAUSED",
    },
    { idempotencyKey: `${p.idempotencyBase}-s` },
  );

  const videoData: Record<string, unknown> = {
    video_id: p.videoId,
    image_url: p.thumbnailUrl,
    message: p.primaryText,
    title: p.headline,
  };
  if (p.link) videoData.call_to_action = { type: "LEARN_MORE", value: { link: p.link } };

  const objectStorySpec: Record<string, unknown> = { page_id: requireEnv("META_PAGE_ID"), video_data: videoData };
  const igId = optionalEnv("META_IG_USER_ID");
  if (igId) objectStorySpec.instagram_user_id = igId;

  const creative = await graph<{ id: string }>(
    "POST",
    `${act()}/adcreatives`,
    { name: `${p.name} – Kreatif`, object_story_spec: objectStorySpec },
    { idempotencyKey: `${p.idempotencyBase}-k` },
  );

  const ad = await graph<{ id: string }>(
    "POST",
    `${act()}/ads`,
    { name: `${p.name} – Reklam`, adset_id: adset.id, creative: { creative_id: creative.id }, status: "PAUSED" },
    { idempotencyKey: `${p.idempotencyBase}-a` },
  );

  return { campaignId: campaign.id, adsetId: adset.id, creativeId: creative.id, adId: ad.id };
}

/** Durum değiştirir (ACTIVE / PAUSED). */
export async function setObjectStatus(objectId: string, status: "ACTIVE" | "PAUSED"): Promise<void> {
  await graph("POST", objectId, { status });
}

export async function campaignInsights(campaignId: string): Promise<Record<string, unknown> | null> {
  const r = await graph<{ data: Record<string, unknown>[] }>("GET", `${campaignId}/insights`, {
    fields: "spend,impressions,reach,clicks,cpm,ctr",
    date_preset: "maximum",
  });
  return r.data?.[0] ?? null;
}
