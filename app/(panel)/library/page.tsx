import { deleteImage, generateNow, updateImage } from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { ImageUploader } from "@/components/ImageUploader";
import { SubmitButton } from "@/components/SubmitButton";
import type { ImageRow } from "@/lib/data";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

export default async function Library({ searchParams }: PageProps<"/library">) {
  const sp = await searchParams;
  const { data } = await db().from("images").select("*").order("created_at", { ascending: false });
  const images = (data ?? []) as ImageRow[];

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <Card title="Görsel yükle">
        <ImageUploader />
        <p className="mt-2 text-xs text-gray-500">
          Her görselin 9:16 dikey bir kopyası otomatik hazırlanır (ürün kırpılmaz, arka plan bulanıklaştırılır). Sistem videolar için
          en az kullanılan görseli seçer.
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {images.map((img) => (
          <Card key={img.id}>
            <div className="flex gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.public_url} alt="" className="h-28 w-28 shrink-0 rounded-lg object-cover" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.vertical_url} alt="" className="h-28 w-16 shrink-0 rounded-lg object-cover" title="9:16 kopya" />
              <div className="min-w-0 text-xs text-gray-500">
                <div className="truncate font-medium text-gray-800">{img.original_name || "görsel"}</div>
                <div>{img.use_count} kez kullanıldı</div>
                {!img.active && <div className="text-amber-700">Pasif (seçilmez)</div>}
              </div>
            </div>
            <form action={updateImage} className="mt-3 space-y-2 text-sm">
              <input type="hidden" name="id" value={img.id} />
              <input name="tags" defaultValue={img.tags.join(", ")} placeholder="etiketler" className="w-full rounded-lg border border-gray-300 px-2 py-1.5" />
              <input name="notes" defaultValue={img.notes} placeholder="not" className="w-full rounded-lg border border-gray-300 px-2 py-1.5" />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="active" defaultChecked={img.active} /> Aktif
                </label>
                <SubmitButton variant="secondary" className="px-3 py-1" pendingText="…">Kaydet</SubmitButton>
              </div>
            </form>
            <div className="mt-2 flex justify-between gap-2">
              <form action={generateNow}>
                <input type="hidden" name="imageId" value={img.id} />
                <input type="hidden" name="from" value="/library" />
                <SubmitButton className="px-3 py-1" pendingText="…">Bu görselden üret</SubmitButton>
              </form>
              <form action={deleteImage}>
                <input type="hidden" name="id" value={img.id} />
                <SubmitButton variant="secondary" className="px-3 py-1 text-red-700" pendingText="…" confirm="Görsel silinsin mi?">
                  Sil
                </SubmitButton>
              </form>
            </div>
          </Card>
        ))}
      </div>
      {!images.length && <p className="text-center text-sm text-gray-500">Henüz görsel yok.</p>}
    </div>
  );
}
