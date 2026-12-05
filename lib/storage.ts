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
