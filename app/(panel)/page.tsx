import Link from "next/link";
import { generateNow, refreshStatus } from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings, IN_PROGRESS, type Generation, type Post } from "@/lib/data";
import { integrationStatus } from "@/lib/env";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

const fmt = (d: string | Date) =>
  new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

/** Saat hesabı render dışında: tarih geçtiyse bir sonraki kontrolde üretilir. */
function nextLabel(next: Date): string {
  return next.getTime() < Date.now() ? "bir sonraki kontrolde (panel açıkken saatte bir)" : fmt(next);
}

export default async function Dashboard({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const s = await getSettings();
  const integ = integrationStatus();
  const gen = s.auto_generation_enabled;

  const [{ data: drafts }, { count: publishedCount }, { data: logs }, { count: activeAds }, { data: pending }, { data: progress }, { data: lastGen }] =
    await Promise.all([
      db().from("posts").select("*").eq("status", "draft").order("created_at", { ascending: false }).limit(8),
      db().from("post_publications").select("id", { count: "exact", head: true }).eq("status", "published"),
      db().from("audit_log").select("*").order("at", { ascending: false }).limit(12),
      db().from("ad_campaigns").select("id", { count: "exact", head: true }).eq("status", "active"),
      db().from("generations").select("*").eq("status", "pending_approval").order("created_at", { ascending: false }),
      db().from("generations").select("*").in("status", IN_PROGRESS).order("created_at", { ascending: false }),
      db().from("generations").select("created_at").in("trigger", ["auto", "manual"]).order("created_at", { ascending: false }).limit(1),
    ]);

  const missing = [
    !integ.metaPublish && "Meta (Instagram/Facebook paylaşımı)",
    !integ.metaAds && "Meta reklam hesabı",
    !integ.telegram && "Telegram bildirimi (isteğe bağlı)",
    gen && !integ.higgsfield && "Higgsfield (video üretimi)",
    gen && !integ.anthropic && "Claude",
  ].filter(Boolean) as string[];

  const last = lastGen?.[0]?.created_at as string | undefined;
  const next = last ? new Date(new Date(last).getTime() + s.generation_interval_days * 86400000) : null;

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />

      {missing.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Henüz bağlanmadı: {missing.join(", ")}. Ayrıntılar için <Link href="/settings" className="underline">Ayarlar</Link>.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Taslak (paylaşılmayı bekleyen)" value={drafts?.length ?? 0} highlight={(drafts?.length ?? 0) > 0} />
        <Stat label="Yapılan paylaşım" value={publishedCount ?? 0} />
        <Stat label="Yayında reklam" value={activeAds ?? 0} />
      </div>

      <Card
        title="Paylaşılmayı bekleyenler"
        actions={
          <Link href="/posts" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            + Fotoğraf / video yükle
          </Link>
        }
      >
        {(drafts ?? []).length ? (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {(drafts as Post[]).map((p) => {
              const preview = p.media_type === "image" ? p.media_url : p.thumbnail_url;
              return (
                <Link key={p.id} href={`/posts/${p.id}`} className="block overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
                  {preview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={preview} alt="" className="aspect-square w-full object-cover" />
                  ) : (
                    <div className="flex aspect-square items-center justify-center text-2xl text-gray-400">▶</div>
                  )}
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-gray-500">Bekleyen taslak yok.</p>
        )}
        <p className="mt-3 text-xs text-gray-500">Onayınız olmadan hiçbir şey yayınlanmaz ve hiçbir reklam harcaması başlamaz.</p>
      </Card>

      {gen && (
        <Card
          title="Otomatik video üretimi"
          actions={
            <div className="flex flex-wrap gap-2">
              <form action={refreshStatus}>
                <input type="hidden" name="from" value="/" />
                <SubmitButton variant="secondary" pendingText="Kontrol ediliyor…">
                  Durumu yenile
                </SubmitButton>
              </form>
              <form action={generateNow}>
                <input type="hidden" name="from" value="/" />
                <SubmitButton pendingText="Başlatılıyor…">Şimdi üret</SubmitButton>
              </form>
            </div>
          }
        >
          <p className="text-sm text-gray-700">
            Her <b>{s.generation_interval_days} günde</b> bir video üretilir.{" "}
            {next ? (
              <>
                Sıradaki: <b>{nextLabel(next)}</b>.
              </>
            ) : (
              "İlk kontrolde başlayacak."
            )}{" "}
            Otomatik üretim için panelin açık olması gerekir.
          </p>
          {[...((pending ?? []) as Generation[]), ...((progress ?? []) as Generation[])].length > 0 && (
            <ul className="mt-3 divide-y divide-gray-100">
              {[...((pending ?? []) as Generation[]), ...((progress ?? []) as Generation[])].map((g) => (
                <li key={g.id}>
                  <Link href={`/content/${g.id}`} className="flex flex-wrap items-center gap-3 py-2 hover:bg-gray-50">
                    <StatusBadge status={g.status} />
                    <span className="line-clamp-1 flex-1 text-sm text-gray-700">{g.caption || "(metin hazırlanıyor)"}</span>
                    <span className="text-xs text-gray-500">{fmt(g.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="Son işlemler">
        <ul className="divide-y divide-gray-100 text-sm">
          {(logs ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap gap-x-3 py-1.5">
              <span className="w-36 shrink-0 text-gray-500">{fmt(l.at)}</span>
              <span className="w-16 shrink-0 text-gray-500">{l.actor}</span>
              <span className="font-mono text-xs leading-5">{l.action}</span>
              {l.generation_id && (
                <Link href={`/content/${l.generation_id}`} className="text-xs leading-5 text-indigo-600 underline">
                  içerik
                </Link>
              )}
              {l.details?.post_id && (
                <Link href={`/posts/${l.details.post_id}`} className="text-xs leading-5 text-indigo-600 underline">
                  paylaşım
                </Link>
              )}
            </li>
          ))}
          {!logs?.length && <li className="py-2 text-gray-500">Henüz kayıt yok.</li>}
        </ul>
      </Card>
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm ${highlight ? "border-amber-300" : "border-gray-200"}`}>
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}
