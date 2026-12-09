import Link from "next/link";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { PostUploader } from "@/components/PostUploader";
import type { Post, PostPublication } from "@/lib/data";
import { db } from "@/lib/supabase";

export const maxDuration = 60;

const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export default async function PostsPage({ searchParams }: PageProps<"/posts">) {
  const sp = await searchParams;
  const [{ data }, { data: pubs }] = await Promise.all([
    db().from("posts").select("*").order("created_at", { ascending: false }).limit(200),
    db().from("post_publications").select("post_id,platform,status"),
  ]);
  const posts = (data ?? []) as Post[];
  const pubsOf = (id: string) => ((pubs ?? []) as Pick<PostPublication, "post_id" | "platform" | "status">[]).filter((p) => p.post_id === id);

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <Card title="Fotoğraf / video yükle">
        <PostUploader />
        <p className="mt-2 text-xs text-gray-500">
          Yüklenen dosyalar taslak olarak kaydedilir. Açıklamayı yazıp onayladığınızda paylaşılır — onayınız olmadan hiçbir şey
          yayınlanmaz.
        </p>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {posts.map((p) => {
          const pp = pubsOf(p.id);
          const published = pp.filter((x) => x.status === "published").map((x) => (x.platform === "instagram" ? "IG" : "FB"));
          const preview = p.media_type === "image" ? p.media_url : p.thumbnail_url;
          return (
            <Link key={p.id} href={`/posts/${p.id}`} className="group overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm hover:shadow">
              <div className="relative aspect-square bg-gray-100">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-3xl text-gray-400">▶</div>
                )}
                {p.media_type === "video" && (
                  <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">Video</span>
                )}
                <span
                  className={`absolute right-2 top-2 rounded px-1.5 py-0.5 text-xs ${
                    published.length ? "bg-emerald-600 text-white" : p.status === "approved" ? "bg-sky-600 text-white" : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {published.length ? `Paylaşıldı: ${published.join("+")}` : p.status === "approved" ? "Onaylandı" : "Taslak"}
                </span>
              </div>
              <div className="p-2">
                <p className="line-clamp-2 text-xs text-gray-700">{p.caption || <span className="text-gray-400">(açıklama yok)</span>}</p>
                <p className="mt-1 text-[11px] text-gray-400">{fmt(p.created_at)}</p>
              </div>
            </Link>
          );
        })}
      </div>
      {!posts.length && <p className="text-center text-sm text-gray-500">Henüz yükleme yok.</p>}
    </div>
  );
}
