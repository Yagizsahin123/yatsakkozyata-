import "server-only";
import sharp from "sharp";
import { db, MEDIA_BUCKET } from "./supabase";

export function publicUrl(path: string): string {
  return db().storage.from(MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function uploadBuffer(path: string, data: Buffer | Uint8Array, contentType: string): Promise<string> {
  const { error } = await db().storage.from(MEDIA_BUCKET).upload(path, data, { contentType, upsert: true });
  if (error) throw new Error(`Depolamaya yüklenemedi (${path}): ${error.message}`);
  return publicUrl(path);
}

export async function removePaths(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await db().storage.from(MEDIA_BUCKET).remove(paths);
  if (error) console.error("Depolamadan silinemedi:", error.message);
}

/**
 * Yüklenen görselden iki JPEG üretir:
 *  - original: en uzun kenar ≤ 2160 px (Meta yalnızca JPEG kabul eder)
 *  - vertical: 1080x1920 (9:16) — ürün kırpılmadan ortalanır, arka plan aynı
 *    görselin bulanık hali. Video modelleri çıktı oranını bu görselden alır.
 */
export async function prepareImages(input: Buffer): Promise<{ original: Buffer; vertical: Buffer }> {
  const base = sharp(input, { failOn: "none" }).rotate(); // EXIF yönünü uygula
  const original = await base
    .clone()
    .resize({ width: 2160, height: 2160, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();

  const W = 1080;
  const H = 1920;
  const background = await sharp(original).resize(W, H, { fit: "cover" }).blur(40).modulate({ brightness: 0.85 }).toBuffer();
  const foreground = await sharp(original).resize(W, H, { fit: "inside" }).toBuffer();
  const vertical = await sharp(background)
    .composite([{ input: foreground, gravity: "center" }])
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();

  return { original, vertical };
}

/**
 * Paylaşım fotoğrafı hazırlar: JPEG (Instagram yalnızca JPEG kabul eder), genişlik ≤ 1440 px,
 * oran Instagram'ın kabul ettiği 4:5 (dikey) – 1.91:1 (yatay) aralığına getirilir.
 * Aralık dışındaki fotoğraflar kırpılmaz; bulanık arka planla kenar eklenir.
 */
export async function prepareFeedImage(input: Buffer): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const MAX_W = 1440;
  const base = await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: MAX_W, height: MAX_W * 2, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();
  const meta = await sharp(base).metadata();
  const w = meta.width ?? MAX_W;
  const h = meta.height ?? MAX_W;
  const ratio = w / h;
  const MIN = 4 / 5;
  const MAX = 1.91;
  if (ratio >= MIN && ratio <= MAX) return { jpeg: base, width: w, height: h };

  // Hedef tuval: çok dikeyse 4:5, çok yataysa 1.91:1
  const W = ratio < MIN ? Math.round(h * MIN) : w;
  const H = ratio < MIN ? h : Math.round(w / MAX);
  const background = await sharp(base).resize(W, H, { fit: "cover" }).blur(40).modulate({ brightness: 0.85 }).toBuffer();
  const composed = await sharp(background).composite([{ input: base, gravity: "center" }]).toBuffer();
  // Kenar eklenince genişlik 1440'ı aşabilir (çok dikey fotoğraflar) → tekrar sığdır.
  const fw = Math.min(W, MAX_W);
  const fh = Math.round((H * fw) / W);
  const jpeg = await sharp(composed).resize(fw, fh).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  return { jpeg, width: fw, height: fh };
}

export async function downloadPath(path: string): Promise<Buffer> {
  const { data, error } = await db().storage.from(MEDIA_BUCKET).download(path);
  if (error || !data) throw new Error(`Dosya okunamadı (${path}): ${error?.message ?? "bulunamadı"}`);
  return Buffer.from(await data.arrayBuffer());
}

/** Tarayıcının dosyayı doğrudan Supabase'e yükleyebilmesi için tek kullanımlık imzalı bağlantı. */
export async function signedUploadUrl(path: string): Promise<string> {
  const { data, error } = await db().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`Yükleme bağlantısı oluşturulamadı: ${error?.message}`);
  return data.signedUrl;
}
