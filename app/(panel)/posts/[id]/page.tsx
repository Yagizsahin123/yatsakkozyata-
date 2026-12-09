import Link from "next/link";
import { notFound } from "next/navigation";
import { deletePost, publishPost, refreshStatus, savePost, suggestPostCaption } from "@/app/actions";
import { AdBox, TargetingForm } from "@/components/AdPanels";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings, type AdCampaign, type Post, type PostPublication } from "@/lib/data";
import { integrationStatus } from "@/lib/env";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

const UUID = /^[0-9a-f-]{36}$/i;
const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export default async function PostPage({ params, searchParams }: PageProps<"/posts/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id)) notFound();
  const { data } = await db().from("posts").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const post = data as Post;
  const s = await getSettings();
  const integ = integrationStatus();
  const [{ data: pubData }, { data: adData }] = await Promise.all([
    db().from("post_publications").select("*").eq("post_id", id),
    db().from("ad_campaigns").select("*").eq("post_id", id).order("created_at", { ascending: false }),
  ]);
  const pubs = (pubData ?? []) as PostPublication[];
  const ads = (adData ?? []) as AdCampaign[];
  const done = (p: PostPublication["platform"]) => pubs.some((x) => x.platform === p && x.status !== "error");
  const locked = pubs.some((x) => x.status !== "error");
  const from = `/posts/${id}`;

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
        <Link href="/posts" className="hover:underline">
          ← Paylaşımlar
        </Link>
        <span>
          {post.media_type === "video" ? "Video" : "Fotoğraf"} · {post.original_name} · {(post.size_bytes / 1048576).toFixed(1)} MB ·{" "}
          {fmt(post.created_at)}
        </span>
        {post.approved_at && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Onaylandı</span>}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,380px)_1fr]">
        <Card title="Önizleme">
          {post.media_type === "video" ? (
            <video src={post.media_url} poster={post.thumbnail_url ?? undefined} controls playsInline className="w-full rounded-lg bg-black" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={post.media_url} alt="" className="w-full rounded-lg" />
          )}
          {post.media_type === "video" && (
            <p className="mt-2 text-xs text-gray-500">
              Facebook&apos;ta videolar Reels olarak paylaşılır (dikey 9:16, 3–90 sn). Instagram&apos;da Reels olarak paylaşılır.
            </p>
          )}
          {!locked && (
            <form action={deletePost} className="mt-3">
              <input type="hidden" name="id" value={post.id} />
              <SubmitButton variant="secondary" className="text-red-700" pendingText="…" confirm="Bu yükleme silinsin mi?">
                Sil
              </SubmitButton>
            </form>
          )}
        </Card>

        <div className="space-y-5">
          <Card title="Açıklama ve paylaşım">
            {locked ? (
              <p className="whitespace-pre-wrap text-sm">{post.caption}</p>
            ) : (
              <form className="space-y-3">
                <input type="hidden" name="id" value={post.id} />
                <label className="block text-sm">
                  <span className="text-gray-700">Açıklama (hashtag&apos;ler dahil)</span>
                  <textarea name="caption" defaultValue={post.caption} rows={7} className={input} placeholder="Paylaşım metnini yazın…" />
                </label>
                <label className="block text-sm">
                  <span className="text-gray-700">Claude için not (isteğe bağlı)</span>
                  <input name="note" defaultValue={post.note} className={input} placeholder="Örn. Hafta sonu %20 indirimden bahset" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton formAction={savePost} variant="secondary" pendingText="Kaydediliyor…">
                    Kaydet
                  </SubmitButton>
                  {integ.anthropic ? (
                    <SubmitButton formAction={suggestPostCaption} variant="secondary" pendingText="Claude yazıyor…">
                      ✨ Claude açıklama yazsın
                    </SubmitButton>
                  ) : (
                    <span className="self-center text-xs text-gray-400">Claude önerisi için ANTHROPIC_API_KEY gerekli</span>
                  )}
                </div>
                <div className="rounded-lg bg-gray-50 p-3">
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="instagram" defaultChecked={s.publish_instagram && !done("instagram")} /> Instagram
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="facebook" defaultChecked={s.publish_facebook && !done("facebook")} /> Facebook
                    </label>
                    <SubmitButton
                      formAction={publishPost}
                      variant="success"
                      pendingText="Paylaşılıyor (1-3 dk sürebilir)…"
                      confirm="Bu içerik seçili hesaplarda herkese açık olarak paylaşılacak. Onaylıyor musunuz?"
                    >
                      ✓ Onayla ve paylaş
                    </SubmitButton>
                  </div>
                  {!integ.metaPublish && (
                    <p className="mt-2 text-xs text-amber-700">Paylaşım için Meta bağlantısı henüz kurulmadı (Ayarlar → Bağlantılar).</p>
                  )}
                </div>
              </form>
            )}

            {pubs.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {pubs.map((p) => (
                  <li key={p.id}>
                    <b>{p.platform === "instagram" ? "Instagram" : "Facebook"}</b>:{" "}
                    {p.status === "published" ? "Paylaşıldı" : p.status === "processing" ? "İşleniyor" : "Hata"}
                    {p.permalink && (
                      <a href={p.permalink} target="_blank" rel="noreferrer" className="ml-2 text-indigo-600 underline">
                        gönderiyi aç
                      </a>
                    )}
                    {p.error && <span className="ml-2 text-red-700">{p.error}</span>}
                  </li>
                ))}
              </ul>
            )}
            {locked && pubs.some((p) => p.status === "error" || !done(p.platform)) && (
              <form action={publishPost} className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <input type="hidden" name="id" value={post.id} />
                {!done("instagram") && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="instagram" defaultChecked /> Instagram
                  </label>
                )}
                {!done("facebook") && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="facebook" defaultChecked /> Facebook
                  </label>
                )}
                <SubmitButton variant="secondary" pendingText="Paylaşılıyor…" confirm="Kalan platformlarda paylaşılsın mı?">
                  Kalan platformlarda paylaş
                </SubmitButton>
              </form>
            )}
            {pubs.some((p) => p.status === "processing") && (
              <form action={refreshStatus} className="mt-2">
                <input type="hidden" name="from" value={from} />
                <SubmitButton variant="secondary" pendingText="…">
                  Durumu yenile
                </SubmitButton>
              </form>
            )}
          </Card>

          {post.approved_at && (
            <Card title="Reklam">
              <p className="mb-3 text-xs text-gray-500">
                “Reklamı hazırla” Meta&apos;da <b>duraklatılmış</b> reklam kurar; para harcanmaz. Limitler: günlük en fazla{" "}
                {s.max_daily_budget_try} TL, toplam en fazla {s.max_campaign_total_try} TL, en fazla {s.max_campaign_days} gün.
              </p>
              <div className="grid gap-4 xl:grid-cols-2">
                <TargetingForm source="post" id={post.id} hasWebsite={!!s.website_url} instagramShare={s.instagram_budget_share} />
                <div className="space-y-3">
                  {ads.map((ad) => (
                    <AdBox key={ad.id} ad={ad} from={from} />
                  ))}
                  {!ads.length && <p className="text-sm text-gray-500">Bu paylaşım için henüz reklam yok.</p>}
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
