import "server-only";
import { db, must } from "./supabase";

export type Settings = {
  id: 1;
  auto_generation_enabled: boolean;
  generation_interval_days: number;
  max_pending_approvals: number;
  max_regenerations: number;
  higgsfield_model: string;
  video_duration: number;
  video_audio: boolean;
  brand_name: string;
  brand_description: string;
  brand_tone: string;
  store_address: string;
  store_lat: number;
  store_lng: number;
  store_phone: string;
  website_url: string;
  fixed_cta: string;
  fixed_hashtags: string;
  publish_instagram: boolean;
  publish_facebook: boolean;
  label_ai_generated: boolean;
  max_daily_budget_try: number;
  max_campaign_total_try: number;
  max_campaign_days: number;
  instagram_budget_share: number;
  instagram_username: string;
  frequency_cap_default: number;
  updated_at: string;
};

export type ImageRow = {
  id: string;
  original_name: string;
  storage_path: string;
  public_url: string;
  vertical_path: string;
  vertical_url: string;
  tags: string[];
  notes: string;
  active: boolean;
  use_count: number;
  last_used_at: string | null;
  created_at: string;
};

export type GenerationStatus =
  | "preparing"
  | "video_generating"
  | "processing_video"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "failed"
  | "superseded";

export type Generation = {
  id: string;
  image_id: string | null;
  parent_id: string | null;
  trigger: "auto" | "manual" | "regenerate";
  status: GenerationStatus;
  regeneration_count: number;
  user_note: string;
  model: string;
  params: Record<string, unknown>;
  video_prompt: string;
  hf_request_id: string | null;
  estimated_cost_usd: number | null;
  video_path: string | null;
  video_url: string | null;
  caption: string;
  hashtags: string[];
  ad_primary_text: string;
  ad_headline: string;
  ad_description: string;
  error: string | null;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  rejected_at: string | null;
};

export type Publication = {
  id: string;
  generation_id: string;
  platform: "instagram" | "facebook";
  status: "processing" | "published" | "error";
  container_id: string | null;
  external_id: string | null;
  permalink: string | null;
  error: string | null;
  created_at: string;
  published_at: string | null;
};

export type AdGoal = "reach" | "profile" | "video_views" | "traffic";

export type PlatformStructure = {
  campaign_id: string;
  creative_id: string;
  adsets: { audience_id: string; adset_id: string; ad_id: string }[];
};

export type AdCampaign = {
  id: string;
  generation_id: string | null;
  post_id: string | null;
  status: "creating" | "paused_ready" | "active" | "paused" | "error";
  goal: AdGoal;
  audience_ids: string[];
  audience_names: string[];
  daily_budget_try: number;
  duration_days: number;
  instagram_share: number;
  frequency_cap: number | null;
  currency: string | null;
  meta_video_id: string | null;
  structure: { instagram?: PlatformStructure; facebook?: PlatformStructure };
  end_time: string | null;
  last_spend: number | null;
  last_insights: AdInsights | null;
  insights_at: string | null;
  recommendations: string | null;
  error: string | null;
  created_at: string;
  activated_at: string | null;
  paused_at: string | null;
};

export type InsightRow = {
  platform: "instagram" | "facebook";
  audience_id: string;
  audience_name: string;
  spend: number;
  impressions: number;
  reach: number;
  frequency: number;
  clicks: number;
  results: number; // hedefe göre sonuç (erişim, profil ziyareti, ThruPlay, bağlantı tıklaması)
  cost_per_result: number | null;
};

export type AdInsights = {
  rows: InsightRow[];
  age_gender: { age: string; gender: string; spend: number; reach: number; results: number }[];
};

export const GOAL_LABELS: Record<AdGoal, string> = {
  reach: "Erişim (çevrede en çok kişiye göster)",
  profile: "Profil / sayfa ziyareti",
  video_views: "Video izlenme (sıcak kitle oluşturur)",
  traffic: "Web sitesi trafiği",
};

export const RESULT_LABELS: Record<AdGoal, string> = {
  reach: "erişilen kişi",
  profile: "profil ziyareti",
  video_views: "tam izlenme (ThruPlay)",
  traffic: "bağlantı tıklaması",
};

export type Post = {
  id: string;
  media_type: "image" | "video";
  storage_path: string;
  media_url: string;
  thumbnail_url: string | null;
  original_name: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  caption: string;
  note: string;
  status: "draft" | "approved";
  created_at: string;
  updated_at: string;
  approved_at: string | null;
};

export type PostPublication = Omit<Publication, "generation_id"> & { post_id: string };

/** Reklam bağlantılarının dönüş adresi (içerik veya paylaşım sayfası). */
export function adSourcePath(ad: Pick<AdCampaign, "generation_id" | "post_id">): string {
  return ad.post_id ? `/posts/${ad.post_id}` : `/content/${ad.generation_id}`;
}

export const STATUS_LABELS: Record<GenerationStatus, string> = {
  preparing: "Hazırlanıyor (metin yazılıyor)",
  video_generating: "Video üretiliyor",
  processing_video: "Video kaydediliyor",
  pending_approval: "Onay bekliyor",
  approved: "Onaylandı",
  rejected: "Reddedildi",
  failed: "Hata",
  superseded: "Yeniden üretildi (eski)",
};

export const IN_PROGRESS: GenerationStatus[] = ["preparing", "video_generating", "processing_video"];

export async function getSettings(): Promise<Settings> {
  return must(await db().from("settings").select("*").eq("id", 1).single(), "Ayarlar okunamadı") as Settings;
}

export async function getGeneration(id: string): Promise<Generation> {
  return must(await db().from("generations").select("*").eq("id", id).single(), "Üretim bulunamadı") as Generation;
}

export async function updateGeneration(id: string, patch: Partial<Generation>): Promise<void> {
  const { error } = await db()
    .from("generations")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Üretim güncellenemedi: ${error.message}`);
}

export async function audit(
  actor: "admin" | "cron" | "system" | "webhook",
  action: string,
  generationId: string | null = null,
  details: Record<string, unknown> = {},
): Promise<void> {
  // Kayıt hatası asıl işlemi bozmasın.
  const { error } = await db().from("audit_log").insert({ actor, action, generation_id: generationId, details });
  if (error) console.error("audit_log yazılamadı:", error.message);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
