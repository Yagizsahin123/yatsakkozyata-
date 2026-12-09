import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { AdInsights, Settings } from "./data";
import { requireEnv } from "./env";

// Model: Claude Opus 5.5. Yapılandırılmış çıktı (JSON şeması) + sunucu tarafı
// "fallbacks": bir güvenlik sınıflandırıcısı isteği geri çevirirse API aynı isteği
// otomatik olarak uygun bir yedek modelle tekrar çalıştırır.
const MODEL = "claude-opus-5-5";

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: requireEnv("ANTHROPIC_API_KEY") });
  return client;
}

function brandContext(s: Settings): string {
  return [
    `Marka: ${s.brand_name}`,
    `Tanım: ${s.brand_description}`,
    `Ton: ${s.brand_tone}`,
    `Mağaza adresi: ${s.store_address}`,
    s.store_phone ? `Telefon: ${s.store_phone}` : "",
    s.website_url ? `Web: ${s.website_url}` : "",
    `Sabit çağrı cümlesi (her açıklamanın sonunda olmalı): ${s.fixed_cta}`,
    `Her gönderide bulunması gereken hashtag'ler: ${s.fixed_hashtags}`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function runStructured<T extends z.ZodType>(
  schema: T,
  system: string,
  content: Anthropic.Beta.Messages.BetaContentBlockParam[],
): Promise<z.infer<T>> {
  const res = await anthropic().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") {
    throw new Error(`Claude isteği reddetti${res.stop_details?.explanation ? `: ${res.stop_details.explanation}` : ""}`);
  }
  if (res.stop_reason === "max_tokens") throw new Error("Claude yanıtı yarıda kesildi (max_tokens)");
  if (!res.parsed_output) throw new Error("Claude yanıtı beklenen biçimde değil");
  return res.parsed_output as z.infer<T>;
}

// ---------------------------------------------------------------------------
// 1) Kreatif: video hareket komutu + açıklama + hashtag + reklam metinleri
// ---------------------------------------------------------------------------
export const CreativeSchema = z.object({
  video_prompt: z
    .string()
    .describe(
      "Higgsfield image-to-video modeli için İNGİLİZCE hareket/kamera komutu. Görseldeki ürünü bozmadan, sakin ve premium bir kamera hareketi tarif et. En fazla 600 karakter.",
    ),
  caption: z.string().describe("Instagram/Facebook açıklaması, Türkçe. 2-5 kısa cümle, emoji ölçülü. Sonunda sabit çağrı cümlesi."),
  hashtags: z.array(z.string()).describe("8-15 adet Türkçe/yerel hashtag, # işaretiyle. Sabit hashtag'leri de içersin."),
  ad_primary_text: z.string().describe("Meta reklamı ana metni, Türkçe, en fazla 250 karakter."),
  ad_headline: z.string().describe("Meta reklam başlığı, Türkçe, en fazla 40 karakter."),
  ad_description: z.string().describe("Meta reklam kısa açıklaması, Türkçe, en fazla 30 karakter."),
});
export type Creative = z.infer<typeof CreativeSchema>;

export async function generateCreative(opts: {
  settings: Settings;
  imageUrl: string;
  imageNotes: string;
  imageTags: string[];
  userNote?: string;
  previous?: { caption: string; video_prompt: string };
}): Promise<Creative> {
  const { settings: s } = opts;
  const system = [
    "Sen Türkiye'deki yerel bir yatak/uyku ürünleri mağazası için sosyal medya içerik uzmanısın.",
    "Görevin: verilen ürün/mağaza görselinden kısa dikey (9:16) bir Reels videosu için hareket komutu ve Türkçe paylaşım/reklam metinleri yazmak.",
    "Kurallar:",
    "- Görselde olmayan bir ürün, fiyat, indirim, kampanya veya garanti uydurma.",
    "- Sağlık iddiası yapma (örn. 'bel ağrısını tedavi eder' gibi).",
    "- Video komutu ürünü değiştirmemeli: yavaş dolly-in, hafif parallax, yumuşak ışık geçişi gibi sakin hareketler kullan; metin/logo üretmesini isteme.",
    "- Türkçe yazım ve noktalama kurallarına uy.",
    "",
    brandContext(s),
  ].join("\n");

  const lines = [
    "Bu görsel için içerik üret.",
    opts.imageTags.length ? `Görsel etiketleri: ${opts.imageTags.join(", ")}` : "",
    opts.imageNotes ? `Görsel notu: ${opts.imageNotes}` : "",
  ];
  if (opts.userNote) {
    lines.push(
      "",
      "ÖNEMLİ — Mağaza sahibi önceki versiyonu şu notla reddetti, buna mutlaka uy:",
      opts.userNote,
    );
    if (opts.previous) {
      lines.push("", `Önceki açıklama: ${opts.previous.caption}`, `Önceki video komutu: ${opts.previous.video_prompt}`);
    }
  }

  return runStructured(CreativeSchema, system, [
    { type: "image", source: { type: "url", url: opts.imageUrl } },
    { type: "text", text: lines.filter((l) => l !== "").join("\n") },
  ]);
}

// ---------------------------------------------------------------------------
// 3) Yüklediğiniz fotoğraf/video için açıklama önerisi
// ---------------------------------------------------------------------------
export const PostCaptionSchema = z.object({
  caption: z.string().describe("Instagram/Facebook açıklaması, Türkçe. 2-5 kısa cümle, emoji ölçülü. Sonunda sabit çağrı cümlesi."),
  hashtags: z.array(z.string()).describe("8-15 adet hashtag, # işaretiyle. Sabit hashtag'leri de içersin."),
});

export async function suggestPostCaption(opts: {
  settings: Settings;
  imageUrl: string | null; // fotoğrafın kendisi veya videonun kapak karesi
  isVideo: boolean;
  note: string;
}): Promise<string> {
  const system = [
    "Sen Türkiye'deki yerel bir yatak/uyku ürünleri mağazası için sosyal medya içerik uzmanısın.",
    "Mağaza sahibinin yüklediği fotoğraf/video için Türkçe paylaşım açıklaması yaz.",
    "Görselde olmayan ürün, fiyat, indirim veya kampanya uydurma; sağlık iddiası yapma.",
    "",
    brandContext(opts.settings),
  ].join("\n");
  const text = [
    opts.isVideo ? "Bu bir videonun kapak karesi; açıklama videonun tamamı için olacak." : "Bu fotoğraf için açıklama yaz.",
    opts.note ? `Mağaza sahibinin notu (mutlaka dikkate al): ${opts.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const content: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  if (opts.imageUrl) content.push({ type: "image", source: { type: "url", url: opts.imageUrl } });
  content.push({ type: "text", text: opts.imageUrl ? text : `${text}\n(Görsel yok; yalnızca nota göre yaz.)` });
  const out = await runStructured(PostCaptionSchema, system, content);
  const tags = out.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return `${out.caption}\n\n${tags}`.trim();
}

// ---------------------------------------------------------------------------
// 4) Reklam sonuçlarını yorumlama — bir sonraki kampanyayı iyileştirmek için
// ---------------------------------------------------------------------------
export async function analyzeAdResults(o: {
  settings: Settings;
  goal: string;
  resultLabel: string;
  dailyBudget: number;
  days: number;
  instagramShare: number;
  insights: AdInsights;
}): Promise<string> {
  const Schema = z.object({
    summary: z.string().describe("2-3 cümlelik özet: ne iyi gitti, ne kötü gitti."),
    recommendations: z
      .array(z.string())
      .describe("3-6 somut öneri. Her biri tek cümle: hangi kitle/yaş/platform için ne yapılmalı (bütçe kaydır, kitleyi kapat, yarıçapı değiştir vb.)."),
  });
  const system = [
    "Sen yerel bir mağazanın Meta (Instagram/Facebook) reklam sonuçlarını yorumlayan uzmansın.",
    "Yalnızca verilen rakamlara dayan; uydurma. Veri azsa (ör. 1000 gösterimden az) bunu söyle ve kesin hüküm verme.",
    "Kitle başı sonuç maliyetini (TL) karşılaştır, sıklığı (frequency) 3'ü geçen kitlelerde reklam yorgunluğu uyarısı ver.",
    `Mağaza: ${o.settings.brand_name}, ${o.settings.store_address}.`,
    `Bütçenin %${o.instagramShare}'i Instagram'a gider; bu oran mağaza sahibinin tercihidir, değiştirmeyi yalnızca veriler çok net gösteriyorsa öner.`,
  ].join("\n");
  const out = await runStructured(Schema, system, [
    {
      type: "text",
      text:
        `Hedef: ${o.goal} (sonuç = ${o.resultLabel}). Günlük ${o.dailyBudget} TL × ${o.days} gün.\n\n` +
        `Kitle × platform sonuçları (JSON):\n${JSON.stringify(o.insights.rows)}\n\n` +
        `Yaş/cinsiyet kırılımı (JSON):\n${JSON.stringify(o.insights.age_gender)}`,
    },
  ]);
  return `${out.summary}\n\n${out.recommendations.map((r) => `• ${r}`).join("\n")}`;
}
