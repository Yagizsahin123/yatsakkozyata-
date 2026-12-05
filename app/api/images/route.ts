import { randomUUID } from "node:crypto";
import { isLoggedIn } from "@/lib/auth";
import { audit, errorMessage } from "@/lib/data";
import { prepareImages, uploadBuffer } from "@/lib/storage";
import { db } from "@/lib/supabase";

export const maxDuration = 60;

// Tarayıcı görseli yüklemeden önce küçültür (Vercel istek sınırı 4.5 MB).
export async function POST(request: Request) {
  if (!(await isLoggedIn())) return Response.json({ error: "Yetkisiz" }, { status: 401 });
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Dosya yok" }, { status: 400 });
    if (!file.type.startsWith("image/")) return Response.json({ error: "Yalnızca görsel yüklenebilir" }, { status: 400 });
    const tags = String(form.get("tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const notes = String(form.get("notes") ?? "").slice(0, 500);

    const { original, vertical } = await prepareImages(Buffer.from(await file.arrayBuffer()));
    const id = randomUUID();
    const storagePath = `images/${id}.jpg`;
    const verticalPath = `images/${id}-9x16.jpg`;
    const publicUrl = await uploadBuffer(storagePath, original, "image/jpeg");
    const verticalUrl = await uploadBuffer(verticalPath, vertical, "image/jpeg");

    const { error } = await db().from("images").insert({
      id,
      original_name: file.name.slice(0, 200),
      storage_path: storagePath,
      public_url: publicUrl,
      vertical_path: verticalPath,
      vertical_url: verticalUrl,
      tags,
      notes,
    });
    if (error) throw new Error(error.message);
    await audit("admin", "image.uploaded", null, { id, name: file.name });
    return Response.json({ ok: true, id });
  } catch (e) {
    return Response.json({ error: errorMessage(e) }, { status: 500 });
  }
}
