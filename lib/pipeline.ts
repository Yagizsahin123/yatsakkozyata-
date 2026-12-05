import "server-only";
import { generateCreative, suggestTargeting } from "./claude";
import {
  audit,
  errorMessage,
  getGeneration,
  getSettings,
  IN_PROGRESS,
  updateGeneration,
  type AdCampaign,
  type Generation,
  type ImageRow,
  type Publication,
  type TargetingOption,
} from "./data";
import { appUrl, optionalEnv } from "./env";
import { assertApproved, assertBudget, clampTargeting } from "./guards";
import { estimateUsd, getModel, getRequestStatus, snapDuration, submitImageToVideo } from "./higgsfield";
import * as meta from "./meta";
import { uploadBuffer } from "./storage";
import { db, must } from "./supabase";
import { notify } from "./telegram";

type Actor = "admin" | "cron" | "system" | "webhook";

const contentLink = (id: string) => {
  try {
    return `${appUrl()}/content/${id}`;
  } catch {
    return undefined;
  }
};

// ===========================================================================
// 1) ÜRETİM
// ===========================================================================

/** Sıradaki görseli seçer: en az kullanılan, en uzun süredir kullanılmayan. */
async function pickImage(): Promise<ImageRow | null> {
  const { data, error } = await db()
    .from("images")
    .select("*")
    .eq("active", true)
    .order("use_count", { ascending: true })
    .order("last_used_at", { ascending: true, nullsFirst: true })
    .limit(5);
  if (error) throw new Error(`Görseller okunamadı: ${error.message}`);
  if (!data?.length) return null;
  // Eşit kullanım sayısındakiler arasında rastgele seç (çeşitlilik için).
  const minUse = data[0].use_count;
  const pool = data.filter((d) => d.use_count === minUse);
  return pool[Math.floor(Math.random() * pool.length)] as ImageRow;
}

/**
 * Yeni üretim kaydı oluşturur (status=preparing) ve kimliğini döndürür.
 * Asıl işi `runGeneration` yapar (Claude metni + Higgsfield gönderimi).
 */
export async function createGeneration(opts: {
  trigger: "auto" | "manual" | "regenerate";
  actor: Actor;
  imageId?: string;
  parent?: Generation;
  note?: string;
}): Promise<string> {
  const s = await getSettings();

  let image: ImageRow | null = null;
  const imageId = opts.parent?.image_id ?? opts.imageId;
  if (imageId) {
    image = must(await db().from("images").select("*").eq("id", imageId).single(), "Görsel bulunamadı") as ImageRow;
  } else {
    image = await pickImage();
  }
  if (!image) throw new Error("Kütüphanede aktif görsel yok. Önce görsel yükleyin.");

  const regenCount = opts.parent ? opts.parent.regeneration_count + 1 : 0;
  if (opts.parent && regenCount > s.max_regenerations) {
    throw new Error(`Yeniden üretim sınırına ulaşıldı (${s.max_regenerations}). Ayarlar'dan artırabilirsiniz.`);
  }

  const model = getModel(s.higgsfield_model);
  const duration = snapDuration(model, s.video_duration);

  const inserted = must(
    await db()
      .from("generations")
      .insert({
        image_id: image.id,
        parent_id: opts.parent?.id ?? null,
        trigger: opts.trigger,
        status: "preparing",
        regeneration_count: regenCount,
        user_note: opts.note ?? "",
        model: model.id,
        params: { duration, audio: model.supportsAudio && s.video_audio },
      })
      .select("id")
      .single(),
    "Üretim kaydı oluşturulamadı",
  ) as { id: string };

  await db()
    .from("images")
    .update({ use_count: image.use_count + 1, last_used_at: new Date().toISOString() })
    .eq("id", image.id);

  await audit(opts.actor, "generation.created", inserted.id, { trigger: opts.trigger, image_id: image.id, model: model.id });
  return inserted.id;
}

/** Claude ile metinleri yazar, Higgsfield'a video isteği gönderir. Hata olursa kaydı "failed" yapar. */
export async function runGeneration(genId: string, actor: Actor): Promise<void> {
  try {
    const g = await getGeneration(genId);
    if (g.status !== "preparing") return;
    const s = await getSettings();
    const image = must(await db().from("images").select("*").eq("id", g.image_id).single(), "Görsel bulunamadı") as ImageRow;

    let previous: { caption: string; video_prompt: string } | undefined;
    if (g.parent_id) {
      const p = await getGeneration(g.parent_id);
      previous = { caption: p.caption, video_prompt: p.video_prompt };
    }

    const creative = await generateCreative({
      settings: s,
      imageUrl: image.public_url,
      imageNotes: image.notes,
      imageTags: image.tags,
      userNote: g.user_note || undefined,
      previous,
    });

    const model = getModel(g.model);
    const params = g.params as { duration: number; audio: boolean };
    const body = model.build({ prompt: creative.video_prompt, imageUrl: image.vertical_url, duration: params.duration, audio: params.audio });

    let estimate: number | null = null;
    try {
      estimate = await estimateUsd(model.id, body);
    } catch (e) {
      console.warn("Maliyet tahmini alınamadı:", errorMessage(e));
    }

    await updateGeneration(genId, {
      video_prompt: creative.video_prompt,
      caption: creative.caption,
      hashtags: creative.hashtags,
      ad_primary_text: creative.ad_primary_text,
      ad_headline: creative.ad_headline,
      ad_description: creative.ad_description,
      estimated_cost_usd: estimate,
    });

    const webhook = optionalEnv("HF_WEBHOOK_SECRET") ? `${appUrl()}/api/webhooks/higgsfield` : undefined;
    const sub = await submitImageToVideo(model.id, body, genId, webhook);
    await updateGeneration(genId, { status: "video_generating", hf_request_id: sub.request_id });
    await audit(actor, "generation.video_submitted", genId, { request_id: sub.request_id, estimate_usd: estimate });
  } catch (e) {
    const msg = errorMessage(e);
    console.error("Üretim hatası:", msg);
    await updateGeneration(genId, { status: "failed", error: msg }).catch(() => {});
    await audit(actor, "generation.failed", genId, { error: msg });
    await notify("⚠️ Video üretimi başarısız", msg, contentLink(genId));
  }
}

/**
 * Higgsfield sonucu geldiğinde (webhook veya yoklama): videoyu kendi depolamamıza
 * kopyalar ve içeriği "onay bekliyor" durumuna alır. Aynı sonuç birden çok kez
 * gelirse yalnızca ilki işlenir.
 */
export async function handleVideoResult(
  requestId: string,
  status: string,
  videoUrl: string | undefined,
  error: string | null | undefined,
  actor: Actor,
): Promise<void> {
  const { data: rows } = await db().from("generations").select("id,status").eq("hf_request_id", requestId).limit(1);
  const g = rows?.[0];
  if (!g || g.status !== "video_generating") return;

  if (status === "failed" || status === "nsfw" || status === "canceled") {
    const msg = status === "nsfw" ? "İçerik denetimine takıldı (nsfw). Farklı görsel veya not ile yeniden deneyin." : error || `Higgsfield: ${status}`;
    await updateGeneration(g.id, { status: "failed", error: msg });
    await audit(actor, "generation.video_failed", g.id, { status, error: msg });
    await notify("⚠️ Video üretilemedi", msg, contentLink(g.id));
    return;
  }
  if (status !== "completed" || !videoUrl) return;

  // Yarış durumunu engelle: yalnızca hâlâ video_generating olan kaydı al.
  const { data: claimed } = await db()
    .from("generations")
    .update({ status: "processing_video", updated_at: new Date().toISOString() })
    .eq("id", g.id)
    .eq("status", "video_generating")
    .select("id");
  if (!claimed?.length) return;

  try {
    const res = await fetch(videoUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`Video indirilemedi (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const path = `videos/${g.id}.mp4`;
    const url = await uploadBuffer(path, buf, "video/mp4");
    await updateGeneration(g.id, { status: "pending_approval", video_path: path, video_url: url, error: null });
    await audit(actor, "generation.pending_approval", g.id, { bytes: buf.length });
    const full = await getGeneration(g.id);
    await notify("🎬 Yeni video onayınızı bekliyor", full.caption.slice(0, 300), contentLink(g.id));
  } catch (e) {
    // Bir sonraki yoklamada tekrar denensin.
    await updateGeneration(g.id, { status: "video_generating", error: errorMessage(e) });
    throw e;
  }
}

/** Takılı kalmış işleri ilerletir (webhook gelmezse yedek yol). */
export async function pollInProgress(actor: Actor): Promise<{ checked: number }> {
  const { data } = await db().from("generations").select("*").in("status", IN_PROGRESS);
  let checked = 0;
  const now = Date.now();
  for (const g of (data ?? []) as Generation[]) {
    const ageMin = (now - new Date(g.updated_at).getTime()) / 60000;
    try {
      if (g.status === "preparing" && ageMin > 20) {
        await updateGeneration(g.id, { status: "failed", error: "Hazırlık yarıda kaldı. 'Yeniden üret' ile tekrar deneyin." });
      } else if (g.status === "processing_video" && ageMin > 15) {
        await updateGeneration(g.id, { status: "video_generating" });
      } else if (g.status === "video_generating" && g.hf_request_id) {
        checked++;
        const st = await getRequestStatus(g.hf_request_id);
        if (["completed", "failed", "nsfw", "canceled"].includes(st.status)) {
          await handleVideoResult(g.hf_request_id, st.status, st.video?.url, st.error, actor);
        }
      }
    } catch (e) {
      console.error(`Yoklama hatası (${g.id}):`, errorMessage(e));
    }
  }
  return { checked };
}

/** Ayarlardaki aralık dolduysa otomatik üretim başlatır. Neden başlatmadığını döndürür. */
export async function maybeAutoGenerate(): Promise<{ started?: string; skipped?: string }> {
  const s = await getSettings();
  if (!s.auto_generation_enabled) return { skipped: "Otomatik üretim kapalı" };

  const { count: inProgress } = await db().from("generations").select("id", { count: "exact", head: true }).in("status", IN_PROGRESS);
  if ((inProgress ?? 0) > 0) return { skipped: "Devam eden üretim var" };

  const { count: pending } = await db()
    .from("generations")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending_approval");
  if ((pending ?? 0) >= s.max_pending_approvals) return { skipped: `Onay bekleyen ${pending} içerik var` };

  const { data: last } = await db()
    .from("generations")
    .select("created_at")
    .in("trigger", ["auto", "manual"])
    .order("created_at", { ascending: false })
    .limit(1);
  if (last?.[0]) {
    const days = (Date.now() - new Date(last[0].created_at).getTime()) / 86400000;
    // Cron saatindeki küçük kaymalar yüzünden bir gün atlanmasın diye 2 saat tolerans.
    if (days < s.generation_interval_days - 2 / 24) {
      return { skipped: `Son üretimden bu yana ${days.toFixed(1)} gün geçti (aralık: ${s.generation_interval_days} gün)` };
    }
  }

  const id = await createGeneration({ trigger: "auto", actor: "cron" });
  await runGeneration(id, "cron");
  return { started: id };
}

// ===========================================================================
// 2) ONAY
// ===========================================================================

export async function approveGeneration(genId: string): Promise<void> {
  const { data } = await db()
    .from("generations")
    .update({ status: "approved", approved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", genId)
    .eq("status", "pending_approval")
    .select("id");
  if (!data?.length) throw new Error("Yalnızca 'Onay bekliyor' durumundaki içerik onaylanabilir.");
  await audit("admin", "generation.approved", genId);
}

export async function rejectGeneration(genId: string, note: string): Promise<void> {
  const { data } = await db()
    .from("generations")
    .update({ status: "rejected", rejected_at: new Date().toISOString(), user_note: note, updated_at: new Date().toISOString() })
    .eq("id", genId)
    .eq("status", "pending_approval")
    .select("id");
  if (!data?.length) throw new Error("Yalnızca 'Onay bekliyor' durumundaki içerik reddedilebilir.");
  await audit("admin", "generation.rejected", genId, { note });
}

/** Notla yeniden üret: eski içerik "superseded" olur, aynı görselden yenisi üretilir. */
export async function regenerate(genId: string, note: string): Promise<string> {
  const g = await getGeneration(genId);
  if (!["pending_approval", "rejected", "failed"].includes(g.status)) {
    throw new Error("Bu içerik şu anda yeniden üretilemez.");
  }
  const newId = await createGeneration({ trigger: "regenerate", actor: "admin", parent: g, note });
  await updateGeneration(genId, { status: "superseded" });
  await audit("admin", "generation.regenerate", genId, { new_id: newId, note });
  return newId;
}

/** Onaydan önce metinleri elle düzeltmek için. */
export async function updateTexts(
  genId: string,
  t: { caption: string; hashtags: string[]; ad_primary_text: string; ad_headline: string; ad_description: string },
): Promise<void> {
  const g = await getGeneration(genId);
  if (!["pending_approval", "approved"].includes(g.status)) throw new Error("Bu içeriğin metni artık düzenlenemez.");
  const { data: pubs } = await db().from("publications").select("id").eq("generation_id", genId).limit(1);
  if (pubs?.length) throw new Error("Paylaşılmış içeriğin metni değiştirilemez.");
  await updateGeneration(genId, t);
  await audit("admin", "generation.texts_edited", genId);
}

// ===========================================================================
// 3) HEDEFLEME ÖNERİLERİ
// ===========================================================================

export async function createTargetingOptions(genId: string): Promise<void> {
  const g = await getGeneration(genId);
  assertApproved(g);
  const s = await getSettings();
  const suggestions = await suggestTargeting({
    settings: s,
    caption: g.caption,
    adText: g.ad_primary_text,
    hasWebsite: !!s.website_url,
  });
  const rows = suggestions.slice(0, 3).map((o) => {
    const c = clampTargeting(o, s);
    return {
      generation_id: genId,
      label: c.label,
      objective: s.website_url ? c.objective : "awareness",
      radius_km: c.radius_km,
      age_min: c.age_min,
      age_max: c.age_max,
      gender: c.gender,
      daily_budget_try: c.daily_budget_try,
      duration_days: c.duration_days,
      rationale: c.rationale,
    };
  });
  await db().from("targeting_options").delete().eq("generation_id", genId).eq("selected", false);
  const { error } = await db().from("targeting_options").insert(rows);
  if (error) throw new Error(`Hedefleme önerileri kaydedilemedi: ${error.message}`);
  await audit("system", "targeting.suggested", genId, { count: rows.length });
}

// ===========================================================================
// 4) ORGANİK YAYIN (yalnızca onaylı içerik)
// ===========================================================================

function fullCaption(g: Generation): string {
  const tags = g.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return `${g.caption}\n\n${tags}`.trim();
}

async function upsertPublication(genId: string, platform: "instagram" | "facebook", patch: Partial<Publication>): Promise<void> {
  const { error } = await db()
    .from("publications")
    .upsert({ generation_id: genId, platform, ...patch }, { onConflict: "generation_id,platform" });
  if (error) throw new Error(`Paylaşım kaydı yazılamadı: ${error.message}`);
}

export async function publishGeneration(genId: string, platforms: ("instagram" | "facebook")[]): Promise<string[]> {
  const g = await getGeneration(genId);
  assertApproved(g); // ← onaysız yayın YOK
  const s = await getSettings();
  const { data: existing } = await db().from("publications").select("*").eq("generation_id", genId);
  const results: string[] = [];

  for (const platform of platforms) {
    const prev = (existing ?? []).find((p: Publication) => p.platform === platform) as Publication | undefined;
    if (prev && prev.status !== "error") {
      results.push(`${platform}: zaten ${prev.status === "published" ? "paylaşıldı" : "işleniyor"}`);
      continue;
    }
    try {
      if (platform === "instagram") {
        const containerId = await meta.igCreateReelContainer({
          videoUrl: g.video_url!,
          caption: fullCaption(g),
          aiLabel: s.label_ai_generated,
        });
        await upsertPublication(genId, "instagram", { status: "processing", container_id: containerId, error: null });
        await audit("admin", "publish.instagram.container", genId, { containerId });
        const st = await meta.igWaitContainer(containerId, 150_000);
        if (st === "FINISHED") {
          const { mediaId, permalink } = await meta.igPublishContainer(containerId);
          await upsertPublication(genId, "instagram", {
            status: "published",
            external_id: mediaId,
            permalink,
            published_at: new Date().toISOString(),
          });
          await audit("admin", "publish.instagram.done", genId, { mediaId });
          results.push("instagram: paylaşıldı");
        } else if (st === null) {
          results.push("instagram: video hâlâ işleniyor — birkaç dakika sonra 'Durumu yenile'ye basın");
        } else {
          throw new Error(`Instagram videoyu işleyemedi (${st})`);
        }
      } else {
        const videoId = await meta.fbPublishReel({ videoUrl: g.video_url!, description: fullCaption(g) });
        await upsertPublication(genId, "facebook", {
          status: "published",
          external_id: videoId,
          published_at: new Date().toISOString(),
          error: null,
        });
        await audit("admin", "publish.facebook.done", genId, { videoId });
        results.push("facebook: paylaşıldı");
      }
    } catch (e) {
      const msg = errorMessage(e);
      await upsertPublication(genId, platform, { status: "error", error: msg });
      await audit("admin", `publish.${platform}.error`, genId, { error: msg });
      results.push(`${platform}: HATA — ${msg}`);
    }
  }
  return results;
}

/** İşlenmekte olan Instagram konteynerlerini kontrol edip hazır olanları yayınlar. */
export async function resumePublications(actor: Actor): Promise<void> {
  const { data } = await db().from("publications").select("*").eq("status", "processing");
  for (const p of (data ?? []) as Publication[]) {
    try {
      const g = await getGeneration(p.generation_id);
      assertApproved(g);
      if (p.platform === "instagram" && p.container_id) {
        const st = await meta.igContainerStatus(p.container_id);
        if (st === "FINISHED") {
          const { mediaId, permalink } = await meta.igPublishContainer(p.container_id);
          await db()
            .from("publications")
            .update({ status: "published", external_id: mediaId, permalink, published_at: new Date().toISOString() })
            .eq("id", p.id);
          await audit(actor, "publish.instagram.done", p.generation_id, { mediaId });
        } else if (st === "ERROR" || st === "EXPIRED") {
          await db().from("publications").update({ status: "error", error: `Instagram: ${st}` }).eq("id", p.id);
        }
      }
    } catch (e) {
      console.error("Paylaşım kontrol hatası:", errorMessage(e));
    }
  }
  // Facebook bağlantılarını tamamla
  const { data: fb } = await db().from("publications").select("*").eq("platform", "facebook").eq("status", "published").is("permalink", null);
  for (const p of (fb ?? []) as Publication[]) {
    if (!p.external_id) continue;
    try {
      const st = await meta.fbVideoStatus(p.external_id);
      if (st.error) await db().from("publications").update({ status: "error", error: st.error }).eq("id", p.id);
      else if (st.permalink) await db().from("publications").update({ permalink: st.permalink }).eq("id", p.id);
    } catch (e) {
      console.error("Facebook durum hatası:", errorMessage(e));
    }
  }
}

// ===========================================================================
// 5) REKLAM — önce DURAKLATILMIŞ oluşturulur, ayrı onayla başlatılır
// ===========================================================================

export type AdInput = {
  targetingOptionId: string | null;
  objective: "awareness" | "traffic";
  radius_km: number;
  age_min: number;
  age_max: number;
  gender: "all" | "female" | "male";
  daily_budget_try: number;
  duration_days: number;
};

export async function createAdDraft(genId: string, input: AdInput): Promise<string> {
  const g = await getGeneration(genId);
  assertApproved(g); // ← onaysız reklam YOK
  const s = await getSettings();
  const c = clampTargeting(input, s);
  if (c.daily_budget_try !== input.daily_budget_try || c.duration_days !== input.duration_days) {
    throw new Error("Bütçe veya süre limitleri aşıyor. Değerleri düşürün ya da Ayarlar'dan limitleri artırın.");
  }
  assertBudget(c, s);
  if (input.objective === "traffic" && !s.website_url) throw new Error("Trafik hedefi için Ayarlar'da web sitesi adresi girin.");

  const row = must(
    await db()
      .from("ad_campaigns")
      .insert({
        generation_id: genId,
        targeting_option_id: input.targetingOptionId,
        status: "creating",
        objective: input.objective,
        radius_km: c.radius_km,
        age_min: c.age_min,
        age_max: c.age_max,
        gender: c.gender,
        daily_budget_try: c.daily_budget_try,
        duration_days: c.duration_days,
      })
      .select("id")
      .single(),
    "Reklam kaydı oluşturulamadı",
  ) as { id: string };

  if (input.targetingOptionId) {
    await db().from("targeting_options").update({ selected: true }).eq("id", input.targetingOptionId);
  }
  await audit("admin", "ad.draft_created", genId, { ad_id: row.id, ...c });
  await buildPausedAd(row.id);
  return row.id;
}

/** Meta tarafında videoyu yükler ve kampanyayı PAUSED olarak kurar. Tekrar çağrılabilir. */
export async function buildPausedAd(adRowId: string): Promise<void> {
  const ad = must(await db().from("ad_campaigns").select("*").eq("id", adRowId).single(), "Reklam bulunamadı") as AdCampaign;
  if (!["creating", "error"].includes(ad.status)) return;
  const g = await getGeneration(ad.generation_id);
  assertApproved(g);
  const s = await getSettings();
  assertBudget(ad, s);
  const image = g.image_id
    ? ((await db().from("images").select("vertical_url").eq("id", g.image_id).single()).data as { vertical_url: string } | null)
    : null;

  try {
    const currency = ad.currency ?? (await meta.adAccountCurrency());
    let videoId = ad.meta_video_id;
    if (!videoId) {
      videoId = await meta.uploadAdVideo(g.video_url!, `Yatsan ${g.id.slice(0, 8)}`);
      await db().from("ad_campaigns").update({ meta_video_id: videoId, currency }).eq("id", ad.id);
    }
    const ready = await meta.waitAdVideoReady(videoId, 120_000);
    if (!ready) throw new Error("Meta reklam videosunu hâlâ işliyor. Birkaç dakika sonra 'Tekrar dene'ye basın.");

    const endTime = new Date(Date.now() + ad.duration_days * 86400000);
    const ids = await meta.createPausedAd({
      name: `Yatsan ${new Date().toLocaleDateString("tr-TR")} ${g.id.slice(0, 6)}`,
      objective: ad.objective,
      dailyBudgetMinor: meta.toMinorUnits(ad.daily_budget_try, currency),
      endTime,
      lat: s.store_lat,
      lng: s.store_lng,
      radiusKm: Number(ad.radius_km),
      ageMin: ad.age_min,
      ageMax: ad.age_max,
      gender: ad.gender,
      videoId,
      thumbnailUrl: image?.vertical_url ?? g.video_url!,
      primaryText: g.ad_primary_text || g.caption,
      headline: g.ad_headline,
      link: s.website_url || undefined,
      idempotencyBase: ad.id,
    });
    await db()
      .from("ad_campaigns")
      .update({
        status: "paused_ready",
        currency,
        meta_campaign_id: ids.campaignId,
        meta_adset_id: ids.adsetId,
        meta_creative_id: ids.creativeId,
        meta_ad_id: ids.adId,
        end_time: endTime.toISOString(),
        error: null,
      })
      .eq("id", ad.id);
    await audit("admin", "ad.paused_created", g.id, { ad_id: ad.id, ...ids });
  } catch (e) {
    const msg = errorMessage(e);
    await db().from("ad_campaigns").update({ status: "error", error: msg }).eq("id", ad.id);
    await audit("admin", "ad.error", g.id, { ad_id: ad.id, error: msg });
    throw e;
  }
}

/** Reklamı başlatır (HARCAMA BAŞLAR). Yalnızca açık onayla, limit kontrolünden sonra. */
export async function activateAd(adRowId: string, confirmedTotalTry: number): Promise<void> {
  const ad = must(await db().from("ad_campaigns").select("*").eq("id", adRowId).single(), "Reklam bulunamadı") as AdCampaign;
  if (!["paused_ready", "paused"].includes(ad.status)) throw new Error("Bu reklam başlatılamaz (durum: " + ad.status + ").");
  if (!ad.meta_campaign_id || !ad.meta_adset_id || !ad.meta_ad_id) throw new Error("Reklam Meta'da tam kurulmamış.");
  const g = await getGeneration(ad.generation_id);
  assertApproved(g);
  const s = await getSettings();
  assertBudget(ad, s);
  const total = ad.daily_budget_try * ad.duration_days;
  if (confirmedTotalTry !== total) throw new Error("Onaylanan toplam bütçe, reklamın bütçesiyle eşleşmiyor.");
  if (ad.end_time && new Date(ad.end_time).getTime() < Date.now()) throw new Error("Reklamın bitiş tarihi geçmiş.");

  await meta.setObjectStatus(ad.meta_ad_id, "ACTIVE");
  await meta.setObjectStatus(ad.meta_adset_id, "ACTIVE");
  await meta.setObjectStatus(ad.meta_campaign_id, "ACTIVE");
  await db().from("ad_campaigns").update({ status: "active", activated_at: new Date().toISOString() }).eq("id", ad.id);
  await audit("admin", "ad.activated", g.id, { ad_id: ad.id, daily: ad.daily_budget_try, days: ad.duration_days, total });
  await notify(
    "💸 Reklam başlatıldı",
    `Günlük ${ad.daily_budget_try} TL × ${ad.duration_days} gün (en fazla ${total} TL), ${ad.radius_km} km yarıçap.`,
    contentLink(g.id),
  );
}

export async function pauseAd(adRowId: string): Promise<void> {
  const ad = must(await db().from("ad_campaigns").select("*").eq("id", adRowId).single(), "Reklam bulunamadı") as AdCampaign;
  if (!ad.meta_campaign_id) throw new Error("Reklam Meta'da bulunamadı.");
  await meta.setObjectStatus(ad.meta_campaign_id, "PAUSED");
  await db().from("ad_campaigns").update({ status: "paused", paused_at: new Date().toISOString() }).eq("id", ad.id);
  await audit("admin", "ad.paused", ad.generation_id, { ad_id: ad.id });
}

export async function refreshAdInsights(adRowId: string): Promise<void> {
  const ad = must(await db().from("ad_campaigns").select("*").eq("id", adRowId).single(), "Reklam bulunamadı") as AdCampaign;
  if (!ad.meta_campaign_id) return;
  const ins = await meta.campaignInsights(ad.meta_campaign_id);
  await db()
    .from("ad_campaigns")
    .update({ last_insights: ins, last_spend: ins?.spend ? Number(ins.spend) : 0 })
    .eq("id", ad.id);
}

export type { TargetingOption };
