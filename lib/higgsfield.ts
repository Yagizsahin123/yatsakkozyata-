import "server-only";
import { Webhook } from "standardwebhooks";
import { optionalEnv, requireEnv } from "./env";

// Kaynak: https://docs.higgsfield.ai (Aralık 2026'da kontrol edildi)
//  - Kimlik: "Authorization: Key <KEY_ID>:<KEY_SECRET>"
//  - Gönderim: POST https://api.higgsfield.ai/<endpoint-id>?hf_webhook=<url>
//  - Durum:    GET  https://api.higgsfield.ai/requests/<request_id>/status
//  - Tahmin:   POST https://api.higgsfield.ai/estimate/<endpoint-id>  → { "usd": "0.094" }
//  - Webhook:  Standard Webhooks imzası (webhook-id / webhook-timestamp / webhook-signature)
//  - Çıktılar 7 gün sonra silinir → videoyu hemen kendi depolamamıza kopyalıyoruz.

const API = "https://api.higgsfield.ai";

export type BuildInput = { prompt: string; imageUrl: string; duration: number; audio: boolean };

export type HiggsfieldModel = {
  id: string; // endpoint id
  label: string;
  note: string;
  durations: number[]; // izin verilen süreler (saniye)
  supportsAudio: boolean;
  build: (i: BuildInput) => Record<string, unknown>;
};

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

/** İstenen süreyi modelin izin verdiği en yakın süreye yuvarlar. */
export function snapDuration(model: HiggsfieldModel, wanted: number): number {
  return model.durations.reduce((best, d) => (Math.abs(d - wanted) < Math.abs(best - wanted) ? d : best));
}

// Not: Görseller sisteme yüklenirken 1080x1920 (9:16) dikey hale getiriliyor;
// aspect_ratio parametresi olmayan modeller çıktı oranını görselden alır.
export const MODELS: HiggsfieldModel[] = [
  {
    id: "kling-video/v2.5-turbo/standard/image-to-video",
    label: "Kling 2.5 Turbo — Standard",
    note: "Ekonomik, varsayılan. 5/10 sn, sessiz.",
    durations: [5, 10],
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration }),
  },
  {
    id: "kling-video/v2.5-turbo/pro/image-to-video",
    label: "Kling 2.5 Turbo — Pro",
    note: "Daha yüksek kalite. 5/10 sn, sessiz.",
    durations: [5, 10],
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration }),
  },
  {
    id: "kling-video/v2.6/pro/image-to-video",
    label: "Kling 2.6 — Pro",
    note: "9:16 seçilebilir, isteğe bağlı doğal ses. 5/10 sn.",
    durations: [5, 10],
    supportsAudio: true,
    build: (i) => ({
      prompt: i.prompt,
      image_url: i.imageUrl,
      duration: i.duration,
      aspect_ratio: "9:16",
      sound: i.audio ? "on" : "off",
    }),
  },
  {
    id: "kling-video/v3.0-turbo/image-to-video",
    label: "Kling 3.0 — Turbo",
    note: "3–15 sn, 720p, sessiz.",
    durations: range(3, 15),
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration, resolution: "720p" }),
  },
  {
    id: "kling-video/v3.0/std/image-to-video",
    label: "Kling 3.0 — Standard",
    note: "3–15 sn, isteğe bağlı doğal ses.",
    durations: range(3, 15),
    supportsAudio: true,
    build: (i) => ({
      prompt: i.prompt,
      image_url: i.imageUrl,
      duration: i.duration,
      sound: i.audio ? "on" : "off",
    }),
  },
  {
    id: "minimax/hailuo-2.3/standard/image-to-video",
    label: "Hailuo 2.3 — Standard",
    note: "768p sabit. 6/10 sn, sessiz.",
    durations: [6, 10],
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration }),
  },
  {
    id: "bytedance/seedance-2.0/image-to-video",
    label: "Seedance 2.0",
    note: "4–15 sn, 720p, isteğe bağlı ses.",
    durations: range(4, 15),
    supportsAudio: true,
    build: (i) => ({
      prompt: i.prompt,
      image_url: i.imageUrl,
      duration: i.duration,
      resolution: "720p",
      generate_audio: i.audio,
    }),
  },
  {
    id: "wan/v2.6/image-to-video",
    label: "Wan 2.6",
    note: "5/10/15 sn, 720p, sessiz.",
    durations: [5, 10, 15],
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration, resolution: "720p" }),
  },
  {
    id: "lightricks/ltx-2.5/image-to-video/fast",
    label: "LTX 2.5 — Fast",
    note: "6/8/10 sn, 9:16, 720p, isteğe bağlı ses.",
    durations: [6, 8, 10],
    supportsAudio: true,
    build: (i) => ({
      prompt: i.prompt,
      image_url: i.imageUrl,
      duration: i.duration,
      resolution: "720p",
      aspect_ratio: "9:16",
      generate_audio: i.audio,
    }),
  },
  {
    id: "pixverse/v6/image-to-video",
    label: "PixVerse v6",
    note: "1–15 sn, 720p, isteğe bağlı ses.",
    durations: range(1, 15),
    supportsAudio: true,
    build: (i) => ({
      prompt: i.prompt,
      image_url: i.imageUrl,
      duration: i.duration,
      resolution: "720p",
      generate_audio: i.audio,
    }),
  },
  {
    id: "alibaba/happy-horse/v1.1/image-to-video",
    label: "HappyHorse 1.1",
    note: "2–15 sn, 720p, sessiz.",
    durations: range(2, 15),
    supportsAudio: false,
    build: (i) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: i.duration, resolution: "720p" }),
  },
];

export const DEFAULT_MODEL_ID = MODELS[0].id;

export function getModel(id: string): HiggsfieldModel {
  return MODELS.find((m) => m.id === id) ?? MODELS[0];
}

function authHeader(): string {
  return `Key ${requireEnv("HF_API_KEY_ID")}:${requireEnv("HF_API_KEY_SECRET")}`;
}

async function hfFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: authHeader(), "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  return `Higgsfield ${res.status}: ${text.slice(0, 500)}`;
}

export type SubmitResult = { request_id: string; status: string };

/** Görselden video üretim isteği gönderir. idempotencyKey: tekrar denemede çift üretimi engeller. */
export async function submitImageToVideo(
  modelId: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
  webhookUrl?: string,
): Promise<SubmitResult> {
  const qs = webhookUrl ? `?hf_webhook=${encodeURIComponent(webhookUrl)}` : "";
  const res = await hfFetch(`/${modelId}${qs}`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res));
  const json = (await res.json()) as SubmitResult;
  if (!json.request_id) throw new Error("Higgsfield yanıtında request_id yok");
  return json;
}

export type HfStatus = {
  status: "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
  request_id: string;
  video?: { url: string };
  error?: string | null;
  expires_at?: string;
};

export async function getRequestStatus(requestId: string): Promise<HfStatus> {
  const res = await hfFetch(`/requests/${encodeURIComponent(requestId)}/status`);
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as HfStatus;
}

/** Tahmini maliyet (USD). Hesabınıza özel fiyatı döndürür. */
export async function estimateUsd(modelId: string, body: Record<string, unknown>): Promise<number> {
  const res = await hfFetch(`/estimate/${modelId}`, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await readError(res));
  const json = (await res.json()) as { usd?: string | number };
  const usd = Number(json.usd);
  if (!Number.isFinite(usd)) throw new Error("Higgsfield tahmin yanıtı okunamadı");
  return usd;
}

export type HfWebhookEvent = {
  request_id: string;
  status: "completed" | "failed" | "nsfw";
  error: string | null;
  expires_at?: string;
  payload: { video?: { url: string; content_type?: string } } | null;
};

/** Webhook imzasını doğrular (ham gövde üzerinden). Geçersizse hata fırlatır. */
export function verifyWebhook(rawBody: string, headers: Headers): HfWebhookEvent {
  const secret = optionalEnv("HF_WEBHOOK_SECRET");
  if (!secret) throw new Error("HF_WEBHOOK_SECRET tanımlı değil; imzasız webhook kabul edilmiyor");
  const wh = new Webhook(secret);
  const h: Record<string, string> = {
    "webhook-id": headers.get("webhook-id") ?? "",
    "webhook-timestamp": headers.get("webhook-timestamp") ?? "",
    "webhook-signature": headers.get("webhook-signature") ?? "",
  };
  return wh.verify(rawBody, h) as HfWebhookEvent;
}
