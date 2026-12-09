import "server-only";
import { buildTargeting, getAudience } from "./audiences";
import { analyzeAdResults, generateCreative, suggestPostCaption } from "./claude";
import {
  audit,
  errorMessage,
  getGeneration,
  getSettings,
  IN_PROGRESS,
  updateGeneration,
  RESULT_LABELS,
  type AdCampaign,
  type AdGoal,
  type AdInsights,
  type InsightRow,
  type Generation,
  type ImageRow,
  type Post,
  type PostPublication,
  type Publication,
} from "./data";
import { appUrl, optionalEnv } from "./env";
import { assertApproved, assertBudget } from "./guards";
import { estimateUsd, getModel, getRequestStatus, snapDuration, submitImageToVideo } from "./higgsfield";
import * as meta from "./meta";
import { downloadPath, prepareFeedImage, publicUrl, removePaths, signedUploadUrl, uploadBuffer } from "./storage";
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
// 5) KENDİ YÜKLEDİĞİNİZ FOTOĞRAF / VİDEO PAYLAŞIMLARI
// ===========================================================================

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime"];
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // Supabase ücretsiz plan dosya sınırı

async function getPost(id: string): Promise<Post> {
  return must(await db().from("posts").select("*").eq("id", id).single(), "Paylaşım bulunamadı") as Post;
}

/** Tarayıcının dosyayı doğrudan depolamaya yüklemesi için yer ayırır. */
export async function createUploadSlot(o: { contentType: string; size: number }) {
  const isImage = IMAGE_TYPES.includes(o.contentType);
  const isVideo = VIDEO_TYPES.includes(o.contentType);
  if (!isImage && !isVideo) throw new Error("Desteklenmeyen dosya türü. Fotoğraf: JPEG/PNG/WebP, video: MP4/MOV.");
  if (o.size > MAX_UPLOAD_BYTES) throw new Error("Dosya 50 MB'tan büyük. Lütfen daha küçük bir dosya yükleyin.");
  const id = crypto.randomUUID();
  const ext = isImage ? "upload" : o.contentType === "video/quicktime" ? "mov" : "mp4";
  const path = `posts/${id}/original.${ext}`;
  const slot = { id, path, uploadUrl: await signedUploadUrl(path), thumbPath: null as string | null, thumbUploadUrl: null as string | null };
  if (isVideo) {
    slot.thumbPath = `posts/${id}/thumb.jpg`;
    slot.thumbUploadUrl = await signedUploadUrl(slot.thumbPath);
  }
  return slot;
}

/** Yükleme bitince kaydı oluşturur. Fotoğraflar Instagram'a uygun JPEG'e çevrilir. */
export async function registerPost(o: {
  id: string;
  path: string;
  contentType: string;
  name: string;
  size: number;
  thumbPath: string | null;
  note: string;
}): Promise<string> {
  if (!o.path.startsWith(`posts/${o.id}/`)) throw new Error("Geçersiz dosya yolu.");
  const isVideo = VIDEO_TYPES.includes(o.contentType);
  let mediaPath = o.path;
  let width: number | null = null;
  let height: number | null = null;
  if (!isVideo) {
    const prepared = await prepareFeedImage(await downloadPath(o.path));
    mediaPath = `posts/${o.id}/image.jpg`;
    await uploadBuffer(mediaPath, prepared.jpeg, "image/jpeg");
    await removePaths([o.path]);
    width = prepared.width;
    height = prepared.height;
  } else {
    await downloadPath(o.path).then((b) => {
      if (b.length > MAX_UPLOAD_BYTES) throw new Error("Video 50 MB'tan büyük.");
    });
  }
  let thumbnailUrl: string | null = null;
  if (o.thumbPath) {
    if (!o.thumbPath.startsWith(`posts/${o.id}/`)) throw new Error("Geçersiz kapak yolu.");
    thumbnailUrl = publicUrl(o.thumbPath);
  }
  const { error } = await db().from("posts").insert({
    id: o.id,
    media_type: isVideo ? "video" : "image",
    storage_path: mediaPath,
    media_url: publicUrl(mediaPath),
    thumbnail_url: thumbnailUrl,
    original_name: o.name.slice(0, 200),
    size_bytes: o.size,
    width,
    height,
    note: o.note.slice(0, 500),
  });
  if (error) throw new Error(`Paylaşım kaydedilemedi: ${error.message}`);
  await audit("admin", "post.uploaded", null, { post_id: o.id, type: isVideo ? "video" : "image" });
  return o.id;
}

export async function savePostText(id: string, caption: string, note: string): Promise<void> {
  const { data: pubs } = await db().from("post_publications").select("id").eq("post_id", id).neq("status", "error").limit(1);
  if (pubs?.length) throw new Error("Paylaşılmış gönderinin metni değiştirilemez.");
  const { error } = await db()
    .from("posts")
    .update({ caption, note: note.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function suggestCaptionForPost(id: string): Promise<void> {
  const post = await getPost(id);
  const caption = await suggestPostCaption({
    settings: await getSettings(),
    imageUrl: post.media_type === "image" ? post.media_url : post.thumbnail_url,
    isVideo: post.media_type === "video",
    note: post.note,
  });
  await db().from("posts").update({ caption, updated_at: new Date().toISOString() }).eq("id", id);
  await audit("admin", "post.caption_suggested", null, { post_id: id });
}

function assertPostApproved(p: Post): void {
  if (p.status !== "approved" || !p.approved_at) {
    throw new Error("Bu paylaşım onaylanmadı. Onaysız içerik yayınlanamaz ve reklamı yapılamaz.");
  }
}

async function upsertPostPublication(postId: string, platform: "instagram" | "facebook", patch: Record<string, unknown>) {
  const { error } = await db()
    .from("post_publications")
    .upsert({ post_id: postId, platform, ...patch }, { onConflict: "post_id,platform" });
  if (error) throw new Error(`Paylaşım kaydı yazılamadı: ${error.message}`);
}

/** Onaylar (taslaksa) ve seçili platformlarda paylaşır. */
export async function approveAndPublishPost(id: string, platforms: ("instagram" | "facebook")[]): Promise<string[]> {
  let post = await getPost(id);
  if (!post.caption.trim()) throw new Error("Önce bir açıklama yazın.");
  if (post.status === "draft") {
    await db()
      .from("posts")
      .update({ status: "approved", approved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "draft");
    await audit("admin", "post.approved", null, { post_id: id });
    post = await getPost(id);
  }
  assertPostApproved(post); // ← onaysız yayın YOK
  const { data: existing } = await db().from("post_publications").select("*").eq("post_id", id);
  const results: string[] = [];

  for (const platform of platforms) {
    const prev = (existing ?? []).find((p: PostPublication) => p.platform === platform) as PostPublication | undefined;
    if (prev && prev.status !== "error") {
      results.push(`${platform}: zaten ${prev.status === "published" ? "paylaşıldı" : "işleniyor"}`);
      continue;
    }
    try {
      if (platform === "instagram") {
        const containerId =
          post.media_type === "video"
            ? await meta.igCreateReelContainer({ videoUrl: post.media_url, caption: post.caption, aiLabel: false })
            : await meta.igCreateImageContainer({ imageUrl: post.media_url, caption: post.caption, aiLabel: false });
        await upsertPostPublication(id, "instagram", { status: "processing", container_id: containerId, error: null });
        const st = await meta.igWaitContainer(containerId, post.media_type === "video" ? 150_000 : 60_000);
        if (st === "FINISHED") {
          const { mediaId, permalink } = await meta.igPublishContainer(containerId);
          await upsertPostPublication(id, "instagram", {
            status: "published",
            external_id: mediaId,
            permalink,
            published_at: new Date().toISOString(),
          });
          await audit("admin", "post.instagram.published", null, { post_id: id, mediaId });
          results.push("instagram: paylaşıldı");
        } else if (st === null) {
          results.push("instagram: video hâlâ işleniyor — birkaç dakika içinde otomatik tamamlanacak");
        } else {
          throw new Error(`Instagram dosyayı işleyemedi (${st})`);
        }
      } else {
        if (post.media_type === "video") {
          const videoId = await meta.fbPublishReel({ videoUrl: post.media_url, description: post.caption });
          await upsertPostPublication(id, "facebook", { status: "published", external_id: videoId, published_at: new Date().toISOString(), error: null });
        } else {
          const { postId } = await meta.fbPublishPhoto({ imageUrl: post.media_url, message: post.caption });
          await upsertPostPublication(id, "facebook", {
            status: "published",
            external_id: postId,
            permalink: `https://www.facebook.com/${postId}`,
            published_at: new Date().toISOString(),
            error: null,
          });
        }
        await audit("admin", "post.facebook.published", null, { post_id: id });
        results.push("facebook: paylaşıldı");
      }
    } catch (e) {
      const msg = errorMessage(e);
      await upsertPostPublication(id, platform, { status: "error", error: msg });
      await audit("admin", `post.${platform}.error`, null, { post_id: id, error: msg });
      results.push(`${platform}: HATA — ${msg}`);
    }
  }
  return results;
}

/** İşlenmekte olan Instagram konteynerlerini (paylaşımlar için) tamamlar. */
export async function resumePostPublications(actor: Actor): Promise<void> {
  const { data } = await db().from("post_publications").select("*").eq("status", "processing");
  for (const p of (data ?? []) as PostPublication[]) {
    try {
      assertPostApproved(await getPost(p.post_id));
      if (p.platform !== "instagram" || !p.container_id) continue;
      const st = await meta.igContainerStatus(p.container_id);
      if (st === "FINISHED") {
        const { mediaId, permalink } = await meta.igPublishContainer(p.container_id);
        await db()
          .from("post_publications")
          .update({ status: "published", external_id: mediaId, permalink, published_at: new Date().toISOString() })
          .eq("id", p.id);
        await audit(actor, "post.instagram.published", null, { post_id: p.post_id, mediaId });
      } else if (st === "ERROR" || st === "EXPIRED") {
        await db().from("post_publications").update({ status: "error", error: `Instagram: ${st}` }).eq("id", p.id);
      }
    } catch (e) {
      console.error("Paylaşım kontrol hatası:", errorMessage(e));
    }
  }
  const { data: fb } = await db()
    .from("post_publications")
    .select("*")
    .eq("platform", "facebook")
    .eq("status", "published")
    .is("permalink", null);
  for (const p of (fb ?? []) as PostPublication[]) {
    if (!p.external_id) continue;
    try {
      const st = await meta.fbVideoStatus(p.external_id);
      if (st.error) await db().from("post_publications").update({ status: "error", error: st.error }).eq("id", p.id);
      else if (st.permalink) await db().from("post_publications").update({ permalink: st.permalink }).eq("id", p.id);
    } catch (e) {
      console.error("Facebook durum hatası:", errorMessage(e));
    }
  }
}

export async function deletePost(id: string): Promise<void> {
  const post = await getPost(id);
  const { data: pubs } = await db().from("post_publications").select("id").eq("post_id", id).eq("status", "published").limit(1);
  if (pubs?.length) throw new Error("Paylaşılmış bir gönderi buradan silinemez (Instagram/Facebook'tan silmeniz gerekir).");
  const { data: ads } = await db().from("ad_campaigns").select("id").eq("post_id", id).limit(1);
  if (ads?.length) throw new Error("Bu gönderiye bağlı reklam var; silinemez.");
  const { error } = await db().from("posts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  const paths = [post.storage_path];
  if (post.thumbnail_url) paths.push(`posts/${id}/thumb.jpg`);
  await removePaths(paths);
  await audit("admin", "post.deleted", null, { post_id: id });
}

// ===========================================================================
// 6) REKLAM — önce DURAKLATILMIŞ oluşturulur, ayrı onayla başlatılır
//    Kaynak: üretilen video (generation) veya yüklediğiniz paylaşım (post)
// ===========================================================================

export type AdSource = { kind: "generation"; id: string } | { kind: "post"; id: string };

export type AdInput = {
  audienceIds: string[];
  goal: AdGoal;
  daily_budget_try: number;
  duration_days: number;
  frequency_cap: number | null;
};

type ResolvedSource = {
  genId: string | null;
  media: { kind: "video"; url: string; thumbnailUrl: string } | { kind: "image"; url: string };
  primaryText: string;
  headline: string;
};

/** Reklamın kaynağını yükler ve ONAYLI olduğunu doğrular. */
async function resolveSource(src: AdSource): Promise<ResolvedSource> {
  const s = await getSettings();
  if (src.kind === "generation") {
    const g = await getGeneration(src.id);
    assertApproved(g);
    const img = g.image_id
      ? ((await db().from("images").select("vertical_url").eq("id", g.image_id).single()).data as { vertical_url: string } | null)
      : null;
    return {
      genId: g.id,
      media: { kind: "video", url: g.video_url!, thumbnailUrl: img?.vertical_url ?? g.video_url! },
      primaryText: g.ad_primary_text || g.caption,
      headline: g.ad_headline || s.brand_name,
    };
  }
  const p = await getPost(src.id);
  assertPostApproved(p);
  const firstPart = p.caption.split(/\n\s*\n/)[0]?.trim() || p.caption;
  return {
    genId: null,
    media:
      p.media_type === "video"
        ? { kind: "video", url: p.media_url, thumbnailUrl: p.thumbnail_url ?? p.media_url }
        : { kind: "image", url: p.media_url },
    primaryText: firstPart.slice(0, 500),
    headline: s.brand_name.slice(0, 40),
  };
}

const sourceOf = (ad: AdCampaign): AdSource =>
  ad.post_id ? { kind: "post", id: ad.post_id } : { kind: "generation", id: ad.generation_id! };

async function getAd(id: string): Promise<AdCampaign> {
  return must(await db().from("ad_campaigns").select("*").eq("id", id).single(), "Reklam bulunamadı") as AdCampaign;
}

export async function createAdDraft(src: AdSource, input: AdInput): Promise<string> {
  const resolved = await resolveSource(src); // ← onaysız reklam YOK
  const s = await getSettings();
  const ids = [...new Set(input.audienceIds)];
  if (!ids.length) throw new Error("En az bir kitle seçin.");
  if (ids.length > 5) throw new Error("En fazla 5 kitle seçebilirsiniz.");
  const auds = await Promise.all(ids.map(getAudience));
  assertBudget(input, s);
  if (input.goal === "traffic" && !s.website_url) throw new Error("Web sitesi trafiği için Ayarlar'da web sitesi adresi girin.");
  if (input.goal === "video_views" && resolved.media.kind !== "video") throw new Error("Video izlenme hedefi yalnızca videolarda kullanılabilir.");
  if (input.goal === "profile" && s.instagram_budget_share > 0 && !s.instagram_username) {
    throw new Error("Profil ziyareti hedefi için Ayarlar'da Instagram kullanıcı adınızı girin.");
  }
  // Meta, kampanya bütçesini kitleler arasında dağıtır; her platformda kitle başına makul bir pay kalsın.
  const minPerAudience = 20;
  const smallest = Math.min(
    ...[s.instagram_budget_share, 100 - s.instagram_budget_share].filter((x) => x > 0).map((x) => (input.daily_budget_try * x) / 100),
  );
  if (smallest / ids.length < minPerAudience) {
    throw new Error(
      `Günlük bütçe seçtiğiniz ${ids.length} kitle için düşük: her platformda kitle başına en az ~${minPerAudience} TL kalmalı. ` +
        "Daha az kitle seçin veya bütçeyi artırın.",
    );
  }

  const row = must(
    await db()
      .from("ad_campaigns")
      .insert({
        generation_id: src.kind === "generation" ? src.id : null,
        post_id: src.kind === "post" ? src.id : null,
        status: "creating",
        goal: input.goal,
        audience_ids: ids,
        audience_names: auds.map((a) => a.name),
        daily_budget_try: input.daily_budget_try,
        duration_days: input.duration_days,
        instagram_share: s.instagram_budget_share,
        frequency_cap: input.goal === "reach" || input.goal === "video_views" ? input.frequency_cap : null,
      })
      .select("id")
      .single(),
    "Reklam kaydı oluşturulamadı",
  ) as { id: string };

  await audit("admin", "ad.draft_created", resolved.genId, { ad_id: row.id, source: src, ...input });
  await buildPausedAd(row.id);
  return row.id;
}

/** Meta tarafında (gerekirse videoyu yükleyip) tüm yapıyı DURAKLATILMIŞ kurar. Tekrar çağrılabilir. */
export async function buildPausedAd(adRowId: string): Promise<void> {
  const ad = await getAd(adRowId);
  if (!["creating", "error"].includes(ad.status)) return;
  const src = await resolveSource(sourceOf(ad));
  const s = await getSettings();
  assertBudget(ad, s);

  try {
    const auds = await Promise.all(ad.audience_ids.map(getAudience));
    const currency = ad.currency ?? (await meta.adAccountCurrency());
    let media: meta.AdMedia;
    if (src.media.kind === "video") {
      let videoId = ad.meta_video_id;
      if (!videoId) {
        videoId = await meta.uploadAdVideo(src.media.url, `Yatsan ${ad.id.slice(0, 8)}`);
        await db().from("ad_campaigns").update({ meta_video_id: videoId, currency }).eq("id", ad.id);
      }
      const ready = await meta.waitAdVideoReady(videoId, 120_000);
      if (!ready) throw new Error("Meta reklam videosunu hâlâ işliyor. Birkaç dakika sonra 'Tekrar dene'ye basın.");
      media = { kind: "video", videoId, thumbnailUrl: src.media.thumbnailUrl };
    } else {
      media = { kind: "image", imageUrl: src.media.url };
    }

    const endTime = new Date(Date.now() + ad.duration_days * 86400000);
    const structure = await meta.createCampaignStructure({
      name: `Yatsan ${new Date().toLocaleDateString("tr-TR")} ${ad.id.slice(0, 6)}`,
      goal: ad.goal,
      dailyBudgetMinor: meta.toMinorUnits(ad.daily_budget_try, currency),
      instagramShare: ad.instagram_share,
      endTime,
      audiences: auds.map((a) => ({ id: a.id, name: a.name, targeting: (pl: meta.Platform) => buildTargeting(a.spec, s, pl) })),
      frequencyCap: ad.frequency_cap,
      media,
      primaryText: src.primaryText,
      headline: src.headline,
      website: s.website_url || undefined,
      instagramUsername: s.instagram_username || undefined,
      idempotencyBase: ad.id,
    });
    await db()
      .from("ad_campaigns")
      .update({ status: "paused_ready", currency, structure, end_time: endTime.toISOString(), error: null })
      .eq("id", ad.id);
    await audit("admin", "ad.paused_created", src.genId, { ad_id: ad.id, structure });
  } catch (e) {
    const msg = errorMessage(e);
    await db().from("ad_campaigns").update({ status: "error", error: msg }).eq("id", ad.id);
    await audit("admin", "ad.error", src.genId, { ad_id: ad.id, error: msg });
    throw e;
  }
}

/** Reklamı başlatır (HARCAMA BAŞLAR). Yalnızca açık onayla, limit kontrolünden sonra. */
export async function activateAd(adRowId: string, confirmedTotalTry: number): Promise<void> {
  const ad = await getAd(adRowId);
  if (!["paused_ready", "paused"].includes(ad.status)) throw new Error("Bu reklam başlatılamaz (durum: " + ad.status + ").");
  if (!ad.structure.instagram && !ad.structure.facebook) throw new Error("Reklam Meta'da tam kurulmamış.");
  const src = await resolveSource(sourceOf(ad)); // onay kontrolü
  const s = await getSettings();
  assertBudget(ad, s);
  const total = ad.daily_budget_try * ad.duration_days;
  if (confirmedTotalTry !== total) throw new Error("Onaylanan toplam bütçe, reklamın bütçesiyle eşleşmiyor.");
  if (ad.end_time && new Date(ad.end_time).getTime() < Date.now()) throw new Error("Reklamın bitiş tarihi geçmiş.");

  await meta.activateStructure(ad.structure);
  await db().from("ad_campaigns").update({ status: "active", activated_at: new Date().toISOString() }).eq("id", ad.id);
  await audit("admin", "ad.activated", src.genId, { ad_id: ad.id, daily: ad.daily_budget_try, days: ad.duration_days, total });
  let link: string | undefined;
  try {
    link = `${appUrl()}/campaigns/${ad.id}`;
  } catch {
    link = undefined;
  }
  await notify(
    "💸 Reklam başlatıldı",
    `Günlük ${ad.daily_budget_try} TL × ${ad.duration_days} gün (en fazla ${total} TL). ` +
      `Kitleler: ${ad.audience_names.join(", ")}. Instagram %${ad.instagram_share} / Facebook %${100 - ad.instagram_share}.`,
    link,
  );
}

export async function pauseAd(adRowId: string): Promise<void> {
  const ad = await getAd(adRowId);
  if (!ad.structure.instagram && !ad.structure.facebook) throw new Error("Reklam Meta'da bulunamadı.");
  await meta.pauseStructure(ad.structure);
  await db().from("ad_campaigns").update({ status: "paused", paused_at: new Date().toISOString() }).eq("id", ad.id);
  await audit("admin", "ad.paused", ad.generation_id, { ad_id: ad.id });
}

/** Hedefe göre "sonuç" sayısı. */
function resultOf(goal: AdGoal, x: { reach: number; clicks: number; link_clicks: number; thruplays: number }): number {
  if (goal === "reach") return x.reach;
  if (goal === "video_views") return x.thruplays;
  if (goal === "traffic") return x.link_clicks;
  return x.clicks; // profil ziyareti: tıklama (profil/sayfaya gidiş)
}

/** Kitle × platform ve yaş/cinsiyet bazında sonuçları Meta'dan çeker. */
export async function refreshAdInsights(adRowId: string): Promise<void> {
  const ad = await getAd(adRowId);
  const nameOf = (audId: string) => ad.audience_names[ad.audience_ids.indexOf(audId)] ?? "?";
  const rows: InsightRow[] = [];
  const ageGender = new Map<string, { age: string; gender: string; spend: number; reach: number; results: number }>();
  for (const platform of ["instagram", "facebook"] as const) {
    const ps = ad.structure[platform];
    if (!ps) continue;
    const ins = await meta.campaignAdsetInsights(ps.campaign_id);
    for (const a of ps.adsets) {
      const x = ins.find((i) => i.adset_id === a.adset_id) ?? { spend: 0, impressions: 0, reach: 0, frequency: 0, clicks: 0, link_clicks: 0, thruplays: 0 };
      const results = resultOf(ad.goal, x);
      rows.push({
        platform,
        audience_id: a.audience_id,
        audience_name: nameOf(a.audience_id),
        spend: x.spend,
        impressions: x.impressions,
        reach: x.reach,
        frequency: x.frequency,
        clicks: x.clicks,
        results,
        cost_per_result: results > 0 ? x.spend / results : null,
      });
    }
    for (const g of await meta.campaignAgeGender(ps.campaign_id)) {
      const k = `${g.age}|${g.gender}`;
      const cur = ageGender.get(k) ?? { age: g.age, gender: g.gender, spend: 0, reach: 0, results: 0 };
      cur.spend += g.spend;
      cur.reach += g.reach;
      cur.results += resultOf(ad.goal, g);
      ageGender.set(k, cur);
    }
  }
  const insights: AdInsights = { rows, age_gender: [...ageGender.values()] };
  await db()
    .from("ad_campaigns")
    .update({ last_insights: insights, last_spend: rows.reduce((t, r) => t + r.spend, 0), insights_at: new Date().toISOString() })
    .eq("id", ad.id);
}

/** Claude sonuçları yorumlar ve bir sonraki kampanya için öneri yazar. */
export async function analyzeAd(adRowId: string): Promise<void> {
  const ad = await getAd(adRowId);
  if (!ad.last_insights?.rows.length) throw new Error("Önce 'Sonuçları getir' ile verileri çekin.");
  const text = await analyzeAdResults({
    settings: await getSettings(),
    goal: ad.goal,
    resultLabel: RESULT_LABELS[ad.goal],
    dailyBudget: ad.daily_budget_try,
    days: ad.duration_days,
    instagramShare: ad.instagram_share,
    insights: ad.last_insights,
  });
  await db().from("ad_campaigns").update({ recommendations: text }).eq("id", ad.id);
  await audit("admin", "ad.analyzed", ad.generation_id, { ad_id: ad.id });
}

