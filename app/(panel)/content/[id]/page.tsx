import Link from "next/link";
import { notFound } from "next/navigation";
import {
  activateAd,
  approve,
  createAd,
  pauseAd,
  publish,
  refreshInsights,
  refreshStatus,
  regenerate,
  reject,
  resuggestTargeting,
  retryAd,
  saveTexts,
} from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import {
  getSettings,
  IN_PROGRESS,
  type AdCampaign,
  type Generation,
  type ImageRow,
  type Publication,
  type TargetingOption,
} from "@/lib/data";
import { getModel } from "@/lib/higgsfield";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });
const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const UUID = /^[0-9a-f-]{36}$/i;

const AD_STATUS: Record<AdCampaign["status"], string> = {
  creating: "Hazırlanıyor",
  paused_ready: "Hazır — DURAKLATILMIŞ (harcama yok)",
  active: "YAYINDA (harcama yapıyor)",
  paused: "Durduruldu",
  error: "Hata",
};
const GENDER: Record<string, string> = { all: "Tümü", female: "Kadın", male: "Erkek" };
const OBJECTIVE: Record<string, string> = { awareness: "Erişim / bilinirlik", traffic: "Web/harita trafiği" };

export default async function ContentPage({ params, searchParams }: PageProps<"/content/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id)) notFound();

  const { data: gData } = await db().from("generations").select("*").eq("id", id).maybeSingle();
  if (!gData) notFound();
  const g = gData as Generation;
  const s = await getSettings();

  const [{ data: img }, { data: opts }, { data: pubs }, { data: ads }, { data: children }] = await Promise.all([
    g.image_id ? db().from("images").select("*").eq("id", g.image_id).maybeSingle() : Promise.resolve({ data: null }),
    db().from("targeting_options").select("*").eq("generation_id", id).order("created_at"),
    db().from("publications").select("*").eq("generation_id", id),
    db().from("ad_campaigns").select("*").eq("generation_id", id).order("created_at", { ascending: false }),
    db().from("generations").select("id,status,created_at").eq("parent_id", id),
  ]);
  const image = img as ImageRow | null;
  const options = (opts ?? []) as TargetingOption[];
  const publications = (pubs ?? []) as Publication[];
  const adRows = (ads ?? []) as AdCampaign[];

  const inProgress = IN_PROGRESS.includes(g.status);
  const editable = (g.status === "pending_approval" || g.status === "approved") && publications.length === 0;
  const canRegenerate = ["pending_approval", "rejected", "failed"].includes(g.status) && g.regeneration_count < s.max_regenerations;
  const done = (p: Publication["platform"]) => publications.some((x) => x.platform === p && x.status !== "error");
  const params_ = g.params as { duration?: number; audio?: boolean };

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/content" className="text-sm text-gray-500 hover:underline">
          ← İçerikler
        </Link>
        <StatusBadge status={g.status} />
        <span className="text-sm text-gray-500">
          {fmt(g.created_at)} · {getModel(g.model).label} · {params_.duration ?? "?"} sn
          {g.estimated_cost_usd != null && ` · tahmini $${Number(g.estimated_cost_usd).toFixed(3)}`}
          {g.regeneration_count > 0 && ` · ${g.regeneration_count}. yeniden üretim`}
        </span>
      </div>

      {g.error && g.status === "failed" && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Hata: {g.error}</div>
      )}
      {g.parent_id && (
        <p className="text-sm text-gray-600">
          Önceki versiyon: <Link href={`/content/${g.parent_id}`} className="text-indigo-600 underline">görüntüle</Link>
          {g.user_note && <> · Notunuz: “{g.user_note}”</>}
        </p>
      )}
      {(children ?? []).length > 0 && (
        <p className="text-sm text-gray-600">
          Yeni versiyon:{" "}
          {(children ?? []).map((c) => (
            <Link key={c.id} href={`/content/${c.id}`} className="mr-2 text-indigo-600 underline">
              {fmt(c.created_at)}
            </Link>
          ))}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,360px)_1fr]">
        {/* Video */}
        <Card title="Video">
          {g.video_url ? (
            <video src={g.video_url} controls playsInline className="aspect-[9/16] w-full rounded-lg bg-black" />
          ) : (
            <div className="flex aspect-[9/16] w-full flex-col items-center justify-center gap-3 rounded-lg bg-gray-100 p-4 text-center text-sm text-gray-600">
              {inProgress ? (
                <>
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
                  Video hazırlanıyor. Bittiğinde Telegram&apos;dan haber vereceğiz.
                  <form action={refreshStatus}>
                    <input type="hidden" name="from" value={`/content/${g.id}`} />
                    <SubmitButton variant="secondary" pendingText="Kontrol ediliyor…">Durumu yenile</SubmitButton>
                  </form>
                </>
              ) : (
                "Video yok."
              )}
            </div>
          )}
          {image && (
            <div className="mt-3 flex items-center gap-3 text-xs text-gray-500">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.public_url} alt="" className="h-14 w-14 rounded object-cover" />
              <span>Kaynak görsel: {image.original_name || image.id.slice(0, 8)}</span>
            </div>
          )}
          {g.video_prompt && (
            <details className="mt-3 text-xs text-gray-500">
              <summary className="cursor-pointer">Video komutu</summary>
              <p className="mt-1">{g.video_prompt}</p>
            </details>
          )}
        </Card>

        <div className="space-y-5">
          {/* Metinler */}
          <Card title="Metinler">
            {editable ? (
              <form action={saveTexts} className="space-y-3">
                <input type="hidden" name="id" value={g.id} />
                <Field label="Açıklama (Instagram/Facebook)">
                  <textarea name="caption" defaultValue={g.caption} rows={5} className={input} />
                </Field>
                <Field label="Hashtag'ler">
                  <textarea name="hashtags" defaultValue={g.hashtags.join(" ")} rows={2} className={input} />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Reklam başlığı">
                    <input name="ad_headline" defaultValue={g.ad_headline} className={input} />
                  </Field>
                  <Field label="Reklam kısa açıklama">
                    <input name="ad_description" defaultValue={g.ad_description} className={input} />
                  </Field>
                </div>
                <Field label="Reklam ana metni">
                  <textarea name="ad_primary_text" defaultValue={g.ad_primary_text} rows={3} className={input} />
                </Field>
                <SubmitButton variant="secondary" pendingText="Kaydediliyor…">Metinleri kaydet</SubmitButton>
              </form>
            ) : (
              <div className="space-y-2 text-sm">
                <p className="whitespace-pre-wrap">{g.caption || <span className="text-gray-400">(henüz yok)</span>}</p>
                <p className="text-indigo-700">{g.hashtags.join(" ")}</p>
                {g.ad_primary_text && (
                  <div className="rounded-lg bg-gray-50 p-3 text-gray-700">
                    <div className="font-medium">{g.ad_headline}</div>
                    <div>{g.ad_primary_text}</div>
                    <div className="text-xs text-gray-500">{g.ad_description}</div>
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Onay */}
          {g.status === "pending_approval" && (
            <Card title="Kararınız">
              <div className="space-y-4">
                <form action={approve}>
                  <input type="hidden" name="id" value={g.id} />
                  <SubmitButton variant="success" pendingText="Onaylanıyor, hedefleme önerileri hazırlanıyor…">
                    ✓ Onayla
                  </SubmitButton>
                  <p className="mt-1 text-xs text-gray-500">Onay yalnızca içeriği hazır işaretler; yayın ve reklam için ayrıca onay istenir.</p>
                </form>
                <RegenerateForm id={g.id} enabled={canRegenerate} max={s.max_regenerations} />
                <form action={reject} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={g.id} />
                  <label className="min-w-48 flex-1 text-sm">
                    <span className="text-gray-700">Reddetme notu (isteğe bağlı)</span>
                    <input name="note" className={input} />
                  </label>
                  <SubmitButton variant="secondary" pendingText="…">Reddet</SubmitButton>
                </form>
              </div>
            </Card>
          )}
          {(g.status === "rejected" || g.status === "failed") && (
            <Card title="Yeniden dene">
              <RegenerateForm id={g.id} enabled={canRegenerate} max={s.max_regenerations} />
            </Card>
          )}

          {/* Onay sonrası */}
          {g.status === "approved" && (
            <>
              <Card title="1) Organik paylaşım">
                {publications.length > 0 && (
                  <ul className="mb-3 space-y-1 text-sm">
                    {publications.map((p) => (
                      <li key={p.id}>
                        <b className="capitalize">{p.platform}</b>:{" "}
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
                <form action={publish} className="flex flex-wrap items-center gap-4">
                  <input type="hidden" name="id" value={g.id} />
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="instagram" defaultChecked={s.publish_instagram && !done("instagram")} /> Instagram Reels
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="facebook" defaultChecked={s.publish_facebook && !done("facebook")} /> Facebook Reels
                  </label>
                  <SubmitButton pendingText="Paylaşılıyor (1-3 dk sürebilir)…" confirm="Video seçili hesaplarda herkese açık olarak paylaşılacak. Emin misiniz?">
                    Şimdi paylaş
                  </SubmitButton>
                </form>
                {publications.some((p) => p.status === "processing") && (
                  <form action={refreshStatus} className="mt-2">
                    <input type="hidden" name="from" value={`/content/${g.id}`} />
                    <SubmitButton variant="secondary" pendingText="…">Paylaşım durumunu yenile</SubmitButton>
                  </form>
                )}
              </Card>

              <Card
                title="2) Hedefleme önerileri"
                actions={
                  <form action={resuggestTargeting}>
                    <input type="hidden" name="id" value={g.id} />
                    <SubmitButton variant="secondary" pendingText="Hazırlanıyor…">Önerileri yeniden üret</SubmitButton>
                  </form>
                }
              >
                <p className="mb-3 text-xs text-gray-500">
                  Değerleri dilediğiniz gibi değiştirebilirsiniz. Limitler: günlük en fazla {s.max_daily_budget_try} TL, toplam en
                  fazla {s.max_campaign_total_try} TL, en fazla {s.max_campaign_days} gün. “Reklamı hazırla” Meta&apos;da{" "}
                  <b>duraklatılmış</b> reklam oluşturur; para harcanmaz.
                </p>
                <div className="grid gap-4 xl:grid-cols-3">
                  {options.map((o) => (
                    <TargetingForm key={o.id} g={g} o={o} hasWebsite={!!s.website_url} />
                  ))}
                  <TargetingForm g={g} hasWebsite={!!s.website_url} />
                </div>
              </Card>

              {adRows.length > 0 && (
                <Card title="3) Reklamlar">
                  <div className="space-y-4">
                    {adRows.map((ad) => (
                      <AdBox key={ad.id} ad={ad} genId={g.id} />
                    ))}
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-700">{label}</span>
      {children}
    </label>
  );
}

function RegenerateForm({ id, enabled, max }: { id: string; enabled: boolean; max: number }) {
  if (!enabled) return <p className="text-sm text-gray-500">Yeniden üretim sınırına ulaşıldı ({max}).</p>;
  return (
    <form action={regenerate} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="min-w-48 flex-1 text-sm">
        <span className="text-gray-700">Ne değişsin? (zorunlu)</span>
        <input name="note" required placeholder="Örn. Daha yavaş kamera, metinde kampanyadan bahsetme" className={input} />
      </label>
      <SubmitButton variant="secondary" pendingText="Başlatılıyor…">↻ Notla yeniden üret</SubmitButton>
    </form>
  );
}

function TargetingForm({ g, o, hasWebsite }: { g: Generation; o?: TargetingOption; hasWebsite: boolean }) {
  return (
    <form action={createAd} className={`space-y-2 rounded-lg border p-3 text-sm ${o?.selected ? "border-emerald-400" : "border-gray-200"}`}>
      <input type="hidden" name="id" value={g.id} />
      <input type="hidden" name="optionId" value={o?.id ?? ""} />
      <div className="font-medium">{o?.label ?? "Kendi ayarım"}</div>
      {o?.rationale && <p className="text-xs text-gray-500">{o.rationale}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Yarıçap (km)">
          <input name="radius_km" type="number" step="0.5" min={1} max={80} defaultValue={o?.radius_km ?? 5} className={input} />
        </Field>
        <Field label="Cinsiyet">
          <select name="gender" defaultValue={o?.gender ?? "all"} className={input}>
            {Object.entries(GENDER).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Yaş (min)">
          <input name="age_min" type="number" min={18} max={65} defaultValue={o?.age_min ?? 25} className={input} />
        </Field>
        <Field label="Yaş (maks)">
          <input name="age_max" type="number" min={18} max={65} defaultValue={o?.age_max ?? 65} className={input} />
        </Field>
        <Field label="Günlük bütçe (TL)">
          <input name="daily_budget_try" type="number" min={1} defaultValue={o?.daily_budget_try ?? 100} className={input} />
        </Field>
        <Field label="Süre (gün)">
          <input name="duration_days" type="number" min={1} defaultValue={o?.duration_days ?? 7} className={input} />
        </Field>
      </div>
      <Field label="Amaç">
        <select name="objective" defaultValue={o?.objective ?? "awareness"} className={input}>
          <option value="awareness">{OBJECTIVE.awareness}</option>
          {hasWebsite && <option value="traffic">{OBJECTIVE.traffic}</option>}
        </select>
      </Field>
      <SubmitButton variant="secondary" className="w-full" pendingText="Meta'da hazırlanıyor (1-3 dk)…">
        Reklamı hazırla (duraklatılmış)
      </SubmitButton>
    </form>
  );
}

function AdBox({ ad, genId }: { ad: AdCampaign; genId: string }) {
  const total = ad.daily_budget_try * ad.duration_days;
  const from = `/content/${genId}`;
  return (
    <div className={`rounded-lg border p-3 text-sm ${ad.status === "active" ? "border-red-300 bg-red-50/40" : "border-gray-200"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>{AD_STATUS[ad.status]}</b>
        <span className="text-xs text-gray-500">{fmt(ad.created_at)}</span>
      </div>
      <p className="mt-1 text-gray-700">
        {OBJECTIVE[ad.objective]} · {ad.radius_km} km · {ad.age_min}-{ad.age_max} yaş · {GENDER[ad.gender]} · günlük{" "}
        {ad.daily_budget_try} TL × {ad.duration_days} gün = <b>en fazla {total} TL</b>
      </p>
      {ad.last_spend != null && <p className="text-xs text-gray-600">Şu ana kadar harcanan: {ad.last_spend} {ad.currency ?? ""}</p>}
      {ad.error && <p className="mt-1 text-red-700">{ad.error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {(ad.status === "paused_ready" || ad.status === "paused") && (
          <form action={activateAd} className="w-full space-y-2 rounded-lg bg-amber-50 p-3">
            <input type="hidden" name="id" value={genId} />
            <input type="hidden" name="adId" value={ad.id} />
            <input type="hidden" name="total" value={total} />
            <label className="flex items-start gap-2">
              <input type="checkbox" name="confirm" required className="mt-1" />
              <span>
                Günlük <b>{ad.daily_budget_try} TL</b>, <b>{ad.duration_days} gün</b> boyunca, toplam <b>en fazla {total} TL</b> reklam
                harcamasını onaylıyorum.
              </span>
            </label>
            <SubmitButton variant="danger" pendingText="Başlatılıyor…" confirm={`Reklam başlatılacak ve en fazla ${total} TL harcanabilecek. Onaylıyor musunuz?`}>
              Reklamı başlat
            </SubmitButton>
          </form>
        )}
        {ad.status === "active" && (
          <form action={pauseAd}>
            <input type="hidden" name="adId" value={ad.id} />
            <input type="hidden" name="from" value={from} />
            <SubmitButton variant="secondary" pendingText="…">⏸ Durdur</SubmitButton>
          </form>
        )}
        {ad.status === "error" && (
          <form action={retryAd}>
            <input type="hidden" name="id" value={genId} />
            <input type="hidden" name="adId" value={ad.id} />
            <SubmitButton variant="secondary" pendingText="Tekrar deneniyor…">Tekrar dene</SubmitButton>
          </form>
        )}
        {ad.meta_campaign_id && (
          <form action={refreshInsights}>
            <input type="hidden" name="adId" value={ad.id} />
            <input type="hidden" name="from" value={from} />
            <SubmitButton variant="secondary" pendingText="…">Harcamayı getir</SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
