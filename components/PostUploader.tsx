"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { finishUpload, requestUpload } from "@/app/actions";

const MAX = 50 * 1024 * 1024;

// Dosyayı sunucunun verdiği tek kullanımlık bağlantıyla doğrudan Supabase'e yükler.
async function putSigned(url: string, blob: Blob): Promise<void> {
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", blob);
  const res = await fetch(url, { method: "PUT", body, headers: { "x-upsert": "false" } });
  if (!res.ok) throw new Error(`Yükleme başarısız (HTTP ${res.status}) ${(await res.text().catch(() => "")).slice(0, 120)}`);
}

// Fotoğrafı tarayıcıda JPEG'e çevirip küçültür (iPhone HEIC dahil, tarayıcı destekliyorsa).
async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const max = 2400;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Fotoğraf işlenemedi"))), "image/jpeg", 0.92),
  );
}

// Videonun 1. saniyesinden kapak karesi çıkarır.
async function videoThumbnail(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((res, rej) => {
      video.onloadeddata = () => res();
      video.onerror = () => rej(new Error("video okunamadı"));
    });
    video.currentTime = Math.min(1, (video.duration || 2) / 2);
    await new Promise<void>((res) => (video.onseeked = () => res()));
    const scale = Math.min(1, 1080 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PostUploader() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [note, setNote] = useState("");

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setLog([]);
    for (const file of Array.from(files)) {
      const add = (l: string) => setLog((x) => [...x, l]);
      try {
        const isVideo = file.type.startsWith("video/");
        let blob: Blob = file;
        let type = file.type;
        if (!isVideo) {
          blob = await toJpeg(file);
          type = "image/jpeg";
        } else if (!["video/mp4", "video/quicktime"].includes(file.type)) {
          throw new Error("Video MP4 veya MOV olmalı");
        }
        if (blob.size > MAX) throw new Error(`${(blob.size / 1048576).toFixed(0)} MB — en fazla 50 MB yüklenebilir`);

        const r = await requestUpload(type, blob.size);
        if (!r.ok) throw new Error(r.error);
        await putSigned(r.slot.uploadUrl, blob);

        let thumbPath: string | null = null;
        if (isVideo && r.slot.thumbUploadUrl && r.slot.thumbPath) {
          const thumb = await videoThumbnail(file);
          if (thumb) {
            await putSigned(r.slot.thumbUploadUrl, thumb);
            thumbPath = r.slot.thumbPath;
          }
        }
        const done = await finishUpload({
          id: r.slot.id,
          path: r.slot.path,
          contentType: type,
          name: file.name,
          size: blob.size,
          thumbPath,
          note,
        });
        if (!done.ok) throw new Error(done.error);
        add(`✓ ${file.name}`);
      } catch (e) {
        add(`✗ ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm">
        <span className="text-gray-700">Not (isteğe bağlı — Claude açıklama yazarken dikkate alır)</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Örn. Yeni gelen visco yatak, hafta sonu mağazada"
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
        />
      </label>
      <label
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-10 text-center text-sm ${
          busy ? "border-gray-200 bg-gray-50 text-gray-400" : "border-indigo-300 bg-indigo-50/40 text-indigo-800 hover:bg-indigo-50"
        }`}
      >
        <span className="text-base font-medium">{busy ? "Yükleniyor… sayfayı kapatmayın" : "Fotoğraf veya video seçin"}</span>
        <span className="mt-1 text-xs text-gray-500">Fotoğraf: JPEG/PNG/WebP/HEIC · Video: MP4/MOV, en fazla 50 MB · birden fazla seçebilirsiniz</span>
        <input
          type="file"
          accept="image/*,video/mp4,video/quicktime"
          multiple
          disabled={busy}
          className="hidden"
          onChange={(e) => onFiles(e.target.files)}
        />
      </label>
      {log.length > 0 && (
        <ul className="text-xs text-gray-600">
          {log.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
