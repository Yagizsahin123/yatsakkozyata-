"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Görseli tarayıcıda küçültür (en uzun kenar 2400 px, JPEG) — Vercel'in 4.5 MB istek sınırı için.
async function downscale(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const max = 2400;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Görsel işlenemedi"))), "image/jpeg", 0.9),
  );
}

export function ImageUploader() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [notes, setNotes] = useState("");

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setLog([]);
    for (const file of Array.from(files)) {
      try {
        const blob = await downscale(file);
        const fd = new FormData();
        fd.append("file", new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
        fd.append("tags", tags);
        fd.append("notes", notes);
        const res = await fetch("/api/images", { method: "POST", body: fd });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        setLog((l) => [...l, `✓ ${file.name}`]);
      } catch (e) {
        setLog((l) => [...l, `✗ ${file.name}: ${e instanceof Error ? e.message : String(e)}`]);
      }
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-gray-700">Etiketler (virgülle, isteğe bağlı)</span>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="yatak, ortopedik, vitrin"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
        <label className="block text-sm">
          <span className="text-gray-700">Not (Claude&apos;a ipucu, isteğe bağlı)</span>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Örn. Yeni sezon visco yatak"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
      </div>
      <label
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center text-sm ${
          busy ? "border-gray-200 bg-gray-50 text-gray-400" : "border-indigo-300 bg-indigo-50/40 text-indigo-800 hover:bg-indigo-50"
        }`}
      >
        <span className="font-medium">{busy ? "Yükleniyor…" : "Görsel seçin veya buraya bırakın"}</span>
        <span className="mt-1 text-xs text-gray-500">JPEG/PNG/WebP, birden fazla seçebilirsiniz</span>
        <input type="file" accept="image/*" multiple disabled={busy} className="hidden" onChange={(e) => onFiles(e.target.files)} />
      </label>
      {log.length > 0 && <ul className="text-xs text-gray-600">{log.map((l) => <li key={l}>{l}</li>)}</ul>}
    </div>
  );
}
