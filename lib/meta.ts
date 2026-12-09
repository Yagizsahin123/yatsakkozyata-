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
  let res: Response;
  try {
    res =
      method === "GET"
        ? await fetch(`${url}?${p.toString()}`, { headers, cache: "no-store" })
        : await fetch(url, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
            body: p.toString(),
            cache: "no-store",
          });
  } catch {
    throw new Error("Meta'ya bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.");
  }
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

/** Instagram fotoğraf gönderisi için konteyner (yalnızca JPEG, oran 4:5 – 1.91:1). */
export async function igCreateImageContainer(o: { imageUrl: string; caption: string; aiLabel: boolean }): Promise<string> {
  const r = await graph<{ id: string }>(
    "POST",
    `${requireEnv("META_IG_USER_ID")}/media`,
    { image_url: o.imageUrl, caption: o.caption, is_ai_generated: o.aiLabel ? true : undefined },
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

/** Facebook Sayfasına fotoğraf paylaşır. */
export async function fbPublishPhoto(o: { imageUrl: string; message: string }): Promise<{ postId: string }> {
  const r = await graph<{ id: string; post_id?: string }>(
    "POST",
    `${requireEnv("META_PAGE_ID")}/photos`,
    { url: o.imageUrl, message: o.message, published: true },
    { accessToken: await pageToken() },
  );
  return { postId: r.post_id ?? r.id };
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

// ---------------------------------------------------------------------------
// Hedefleme aramaları (Targeting Search API)
// ---------------------------------------------------------------------------
export type GeoResult = { key: string; name: string; type: string; region?: string; country_code?: string };
export type DetailedResult = {
  id: string;
  name: string;
  kind: "interests" | "behaviors" | "life_events";
  size_lower?: number;
  size_upper?: number;
  path?: string[];
  description?: string | null;
};

/** Türkiye'de il/ilçe/semt/mahalle/posta kodu arar. */
export async function searchGeo(q: string): Promise<GeoResult[]> {
  const r = await graph<{ data: GeoResult[] }>("GET", "search", {
    type: "adgeolocation",
    q,
    country_code: "TR",
    location_types: ["region", "city", "zip"],
    limit: 15,
  });
  return (r.data ?? []).map((g) => ({ key: String(g.key), name: g.name, type: g.type, region: g.region, country_code: g.country_code }));
}

type RawDetailed = {
  id: string;
  name: string;
  audience_size?: number;
  audience_size_lower_bound?: number;
  audience_size_upper_bound?: number;
  path?: string[];
  description?: string | null;
};
const toDetailed = (kind: DetailedResult["kind"]) => (x: RawDetailed): DetailedResult => ({
  id: String(x.id),
  name: x.name,
  kind,
  size_lower: x.audience_size_lower_bound ?? x.audience_size,
  size_upper: x.audience_size_upper_bound ?? x.audience_size,
  path: x.path,
  description: x.description ?? null,
});

/** İlgi alanı arar (anahtar kelimenin Meta'daki karşılığı). */
export async function searchInterests(q: string): Promise<DetailedResult[]> {
  const r = await graph<{ data: RawDetailed[] }>("GET", "search", { type: "adinterest", q, limit: 20 });
  return (r.data ?? []).map(toDetailed("interests"));
}

/** Verilen ilgi alanlarına benzer ilgi alanları önerir. */
export async function suggestInterests(names: string[]): Promise<DetailedResult[]> {
  if (!names.length) return [];
  const r = await graph<{ data: RawDetailed[] }>("GET", "search", { type: "adinterestsuggestion", interest_list: names, limit: 20 });
  return (r.data ?? []).map(toDetailed("interests"));
}

/** Yaşam olayları veya davranışların tam listesi. */
export async function browseCategory(cls: "life_events" | "behaviors"): Promise<DetailedResult[]> {
  const r = await graph<{ data: RawDetailed[] }>("GET", "search", { type: "adTargetingCategory", class: cls });
  return (r.data ?? []).map(toDetailed(cls));
}

/** Hedeflemenin tahmini kitle büyüklüğü. */
export async function reachEstimate(targeting: Record<string, unknown>): Promise<{ lower: number; upper: number }> {
  type E = { users_lower_bound?: number; users_upper_bound?: number; estimate_ready?: boolean };
  const r = await graph<E & { data?: E }>("GET", `${act()}/reachestimate`, { targeting_spec: targeting });
  const d = r.data ?? r;
  return { lower: Number(d.users_lower_bound ?? 0), upper: Number(d.users_upper_bound ?? 0) };
}

// ---------------------------------------------------------------------------
// Özel kitleler (Custom Audiences)
// ---------------------------------------------------------------------------
const CA_TOS_HINT =
  " — Özel kitle oluşturmak için reklam hesabında 'Özel Kitle Koşulları'nı bir kez kabul etmeniz gerekir: " +
  "https://www.facebook.com/ads/manage/customaudiences/tos.php";

/** Son N günde Instagram profilinizle VEYA Facebook sayfanızla etkileşime girenler. */
export async function createEngagersAudience(retentionDays: number): Promise<string> {
  const retention = Math.min(730, Math.max(1, retentionDays)) * 86400;
  const rules: unknown[] = [
    {
      event_sources: [{ id: requireEnv("META_PAGE_ID"), type: "page" }],
      retention_seconds: retention,
      filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: "page_engaged" }] },
    },
  ];
  const igId = optionalEnv("META_IG_USER_ID");
  if (igId) {
    rules.push({
      event_sources: [{ id: igId, type: "ig_business" }],
      retention_seconds: retention,
      filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: "ig_business_profile_all" }] },
    });
  }
  try {
    const r = await graph<{ id: string }>("POST", `${act()}/customaudiences`, {
      name: `Yatsan – Etkileşimde bulunanlar (${retentionDays} gün)`,
      rule: { inclusions: { operator: "or", rules } },
      prefill: 1,
    });
    return r.id;
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : e}${CA_TOS_HINT}`);
  }
}

/** Kaynak kitleye en çok benzeyen kişiler (Türkiye'de). Konum, reklam setinin hedeflemesinden gelir. */
export async function createLookalike(originId: string, ratio: number): Promise<string> {
  try {
    const r = await graph<{ id: string }>("POST", `${act()}/customaudiences`, {
      name: `Yatsan – Benzer kitle %${Math.round(ratio * 100)}`,
      subtype: "LOOKALIKE",
      origin_audience_id: originId,
      lookalike_spec: { ratio },
    });
    return r.id;
  } catch (e) {
    throw new Error(
      `${e instanceof Error ? e.message : e} — Benzer kitle için kaynak kitlede en az 100 kişi olmalı; etkileşim kitleniz büyüdükçe tekrar deneyin.`,
    );
  }
}

export async function customAudienceSize(id: string): Promise<number | null> {
  const r = await graph<{ approximate_count_lower_bound?: number; approximate_count?: number }>("GET", id, {
    fields: "approximate_count_lower_bound",
  });
  const n = r.approximate_count_lower_bound ?? r.approximate_count;
  return typeof n === "number" ? n : null;
}

// ---------------------------------------------------------------------------
// Kampanya yapısı: platform başına bir kampanya (otomatik bütçe dağıtımı / CBO),
// her kitle için bir reklam seti. Bütçe platformlar arasında sabit oranla bölünür,
// platform içinde Meta parayı en iyi sonuç veren kitleye kaydırır.
// ---------------------------------------------------------------------------
export type AdMedia =
  | { kind: "video"; videoId: string; thumbnailUrl: string }
  | { kind: "image"; imageUrl: string };

export type Goal = "reach" | "profile" | "video_views" | "traffic";
export type Platform = "instagram" | "facebook";

export const GOAL_CONFIG: Record<Goal, { objective: string; optimization: string }> = {
  reach: { objective: "OUTCOME_AWARENESS", optimization: "REACH" },
  profile: { objective: "OUTCOME_TRAFFIC", optimization: "PROFILE_VISIT" },
  video_views: { objective: "OUTCOME_ENGAGEMENT", optimization: "THRUPLAY" },
  traffic: { objective: "OUTCOME_TRAFFIC", optimization: "LINK_CLICKS" },
};

export type CampaignPlan = {
  name: string;
  goal: Goal;
  dailyBudgetMinor: number; // toplam günlük bütçe (en küçük para birimi)
  instagramShare: number; // 0-100
  endTime: Date;
  audiences: { id: string; name: string; targeting: (p: Platform) => Record<string, unknown> }[];
  frequencyCap: number | null; // yalnızca erişim hedefinde: 7 günde en fazla N gösterim
  media: AdMedia;
  primaryText: string;
  headline: string;
  website?: string;
  instagramUsername?: string;
  idempotencyBase: string;
};

export type PlatformIds = { campaign_id: string; creative_id: string; adsets: { audience_id: string; adset_id: string; ad_id: string }[] };
export type CampaignStructure = { instagram?: PlatformIds; facebook?: PlatformIds };

/** Toplam günlük bütçeyi Instagram / Facebook olarak böler (en küçük birimde, toplam korunur). */
export function splitBudget(totalMinor: number, instagramShare: number): { instagram: number; facebook: number } {
  const share = Math.min(100, Math.max(0, instagramShare));
  const instagram = Math.round((totalMinor * share) / 100);
  return { instagram, facebook: totalMinor - instagram };
}

function profileLink(platform: Platform, p: CampaignPlan): string {
  if (platform === "instagram") {
    if (!p.instagramUsername) throw new Error("Profil ziyareti için Ayarlar'da Instagram kullanıcı adınızı girin.");
    return `https://www.instagram.com/${p.instagramUsername.replace(/^@/, "")}`;
  }
  return `https://www.facebook.com/${requireEnv("META_PAGE_ID")}`;
}

function buildCreativeSpec(platform: Platform, p: CampaignPlan): Record<string, unknown> {
  const spec: Record<string, unknown> = { page_id: requireEnv("META_PAGE_ID") };
  const igId = optionalEnv("META_IG_USER_ID");
  if (igId) spec.instagram_user_id = igId;

  let link: string;
  let cta: Record<string, unknown> | undefined;
  if (p.goal === "profile") {
    link = profileLink(platform, p);
    cta = { type: platform === "instagram" ? "VIEW_INSTAGRAM_PROFILE" : "VISIT_PROFILE", value: { link } };
  } else if (p.goal === "traffic") {
    if (!p.website) throw new Error("Web sitesi trafiği için Ayarlar'da web sitesi adresi girin.");
    link = p.website;
    cta = { type: "LEARN_MORE", value: { link } };
  } else {
    // Erişim / video izlenme: bağlantı ikincil; web sitesi yoksa profil/sayfa adresi
    link =
      p.website ||
      (platform === "instagram" && p.instagramUsername
        ? `https://www.instagram.com/${p.instagramUsername.replace(/^@/, "")}`
        : `https://www.facebook.com/${requireEnv("META_PAGE_ID")}`);
    cta = undefined;
  }

  if (p.media.kind === "video") {
    spec.video_data = {
      video_id: p.media.videoId,
      image_url: p.media.thumbnailUrl,
      message: p.primaryText,
      title: p.headline,
      ...(cta ? { call_to_action: cta } : {}),
    };
  } else {
    spec.link_data = {
      picture: p.media.imageUrl,
      link,
      message: p.primaryText,
      name: p.headline,
      call_to_action: cta ?? { type: "LEARN_MORE", value: { link } },
    };
  }
  return spec;
}

/** Tüm yapıyı DURAKLATILMIŞ kurar (harcama yok). */
export async function createCampaignStructure(p: CampaignPlan): Promise<CampaignStructure> {
  if (p.goal === "video_views" && p.media.kind !== "video") throw new Error("Video izlenme hedefi yalnızca video içeriklerde kullanılabilir.");
  if (!p.audiences.length) throw new Error("En az bir kitle seçin.");
  const cfg = GOAL_CONFIG[p.goal];
  const split = splitBudget(p.dailyBudgetMinor, p.instagramShare);
  const out: CampaignStructure = {};

  for (const platform of ["instagram", "facebook"] as Platform[]) {
    const budget = split[platform];
    if (budget <= 0) continue;
    if (platform === "instagram" && !optionalEnv("META_IG_USER_ID")) throw new Error("Instagram reklamı için META_IG_USER_ID gerekli.");
    const label = platform === "instagram" ? "Instagram" : "Facebook";
    const key = `${p.idempotencyBase}-${platform}`;

    const campaign = await graph<{ id: string }>(
      "POST",
      `${act()}/campaigns`,
      {
        name: `${p.name} – ${label}`,
        objective: cfg.objective,
        status: "PAUSED",
        special_ad_categories: [],
        daily_budget: budget, // kampanya bütçesi: Meta kitleler arasında en iyi sonuca göre dağıtır
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      },
      { idempotencyKey: `${key}-c` },
    );

    let creativeId: string;
    try {
      creativeId = (
        await graph<{ id: string }>(
          "POST",
          `${act()}/adcreatives`,
          { name: `${p.name} – ${label} kreatif`, object_story_spec: buildCreativeSpec(platform, p) },
          { idempotencyKey: `${key}-k` },
        )
      ).id;
    } catch (e) {
      if (p.goal === "profile") {
        throw new Error(
          `${e instanceof Error ? e.message : e} — Profil ziyareti reklamları Meta'da kademeli açılıyor; hesabınızda açık değilse "Erişim" hedefini kullanın.`,
        );
      }
      throw e;
    }

    const adsets: PlatformIds["adsets"] = [];
    for (const [i, aud] of p.audiences.entries()) {
      const adsetParams: Record<string, unknown> = {
        name: `${p.name} – ${label} – ${aud.name}`,
        campaign_id: campaign.id,
        billing_event: "IMPRESSIONS",
        optimization_goal: cfg.optimization,
        start_time: Math.floor(Date.now() / 1000),
        end_time: Math.floor(p.endTime.getTime() / 1000),
        targeting: aud.targeting(platform),
        status: "PAUSED",
      };
      if (p.goal === "profile") {
        adsetParams.destination_type = platform === "instagram" ? "INSTAGRAM_PROFILE" : "FACEBOOK_PAGE";
        adsetParams.promoted_object = { page_id: requireEnv("META_PAGE_ID") };
      }
      if (p.goal === "traffic") adsetParams.destination_type = "WEBSITE";
      if (p.frequencyCap && (p.goal === "reach" || p.goal === "video_views")) {
        adsetParams.frequency_control_specs = [{ event: "IMPRESSIONS", interval_days: 7, max_frequency: p.frequencyCap }];
      }
      const adset = await graph<{ id: string }>("POST", `${act()}/adsets`, adsetParams, { idempotencyKey: `${key}-s${i}` });
      const ad = await graph<{ id: string }>(
        "POST",
        `${act()}/ads`,
        { name: `${p.name} – ${label} – ${aud.name}`, adset_id: adset.id, creative: { creative_id: creativeId }, status: "PAUSED" },
        { idempotencyKey: `${key}-a${i}` },
      );
      adsets.push({ audience_id: aud.id, adset_id: adset.id, ad_id: ad.id });
    }
    out[platform] = { campaign_id: campaign.id, creative_id: creativeId, adsets };
  }
  return out;
}

/** Tüm yapıyı başlatır: önce reklamlar ve reklam setleri, en son kampanyalar. */
export async function activateStructure(s: CampaignStructure): Promise<void> {
  for (const ps of [s.instagram, s.facebook]) {
    if (!ps) continue;
    for (const a of ps.adsets) {
      await setObjectStatus(a.ad_id, "ACTIVE");
      await setObjectStatus(a.adset_id, "ACTIVE");
    }
  }
  for (const ps of [s.instagram, s.facebook]) if (ps) await setObjectStatus(ps.campaign_id, "ACTIVE");
}

export async function pauseStructure(s: CampaignStructure): Promise<void> {
  for (const ps of [s.instagram, s.facebook]) if (ps) await setObjectStatus(ps.campaign_id, "PAUSED");
}

/** Durum değiştirir (ACTIVE / PAUSED). */
export async function setObjectStatus(objectId: string, status: "ACTIVE" | "PAUSED"): Promise<void> {
  await graph("POST", objectId, { status });
}

// ---------------------------------------------------------------------------
// Sonuçlar (Insights API)
// ---------------------------------------------------------------------------
type RawInsight = {
  adset_id?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  frequency?: string;
  clicks?: string;
  inline_link_clicks?: string;
  video_thruplay_watched_actions?: { action_type: string; value: string }[];
  age?: string;
  gender?: string;
};
export type AdsetInsight = {
  adset_id: string;
  spend: number;
  impressions: number;
  reach: number;
  frequency: number;
  clicks: number;
  link_clicks: number;
  thruplays: number;
};
const n = (v?: string) => (v ? Number(v) : 0);
const thru = (r: RawInsight) => (r.video_thruplay_watched_actions ?? []).reduce((t, a) => t + Number(a.value || 0), 0);
const INSIGHT_FIELDS = "adset_id,spend,impressions,reach,frequency,clicks,inline_link_clicks,video_thruplay_watched_actions";

export async function campaignAdsetInsights(campaignId: string): Promise<AdsetInsight[]> {
  const r = await graph<{ data: RawInsight[] }>("GET", `${campaignId}/insights`, {
    level: "adset",
    fields: INSIGHT_FIELDS,
    date_preset: "maximum",
  });
  return (r.data ?? []).map((x) => ({
    adset_id: String(x.adset_id),
    spend: n(x.spend),
    impressions: n(x.impressions),
    reach: n(x.reach),
    frequency: n(x.frequency),
    clicks: n(x.clicks),
    link_clicks: n(x.inline_link_clicks),
    thruplays: thru(x),
  }));
}

export async function campaignAgeGender(
  campaignId: string,
): Promise<{ age: string; gender: string; spend: number; reach: number; clicks: number; link_clicks: number; thruplays: number }[]> {
  const r = await graph<{ data: RawInsight[] }>("GET", `${campaignId}/insights`, {
    breakdowns: "age,gender",
    fields: "spend,reach,clicks,inline_link_clicks,video_thruplay_watched_actions",
    date_preset: "maximum",
  });
  return (r.data ?? []).map((x) => ({
    age: x.age ?? "?",
    gender: x.gender ?? "?",
    spend: n(x.spend),
    reach: n(x.reach),
    clicks: n(x.clicks),
    link_clicks: n(x.inline_link_clicks),
    thruplays: thru(x),
  }));
}
