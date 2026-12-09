import Link from "next/link";
import { notFound } from "next/navigation";
import { activateAd, analyzeAd, pauseAd, refreshInsights, retryAd } from "@/app/actions";
import { AD_STATUS } from "@/components/AdPanels";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { adSourcePath, GOAL_LABELS, RESULT_LABELS, type AdCampaign, type InsightRow } from "@/lib/data";
import { integrationStatus } from "@/lib/env";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

const UUID = /^[0-9a-f-]{36}$/i;
const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });
const tl = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("tr-TR", { maximumFractionDigits: 2 })} TL`);
const num = (n: number) => n.toLocaleString("tr-TR", { maximumFractionDigits: 1 });
const GENDER: Record<string, string> = { male: "Erkek", female: "Kadın", unknown: "Bilinmiyor" };

export default async function CampaignPage({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id)) notFound();
  const { data } = await db().from("ad_campaigns").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const ad = data as AdCampaign;
  const from = `/campaigns/${id}`;
  const total = ad.daily_budget_try * ad.duration_days;
  const ig = Math.round((ad.daily_budget_try * ad.instagram_share) / 100);
  const rows = ad.last_insights?.rows ?? [];
  const best = rows.filter((r) => r.cost_per_result != null && r.results >= 10).sort((a, b) => a.cost_per_result! - b.cost_per_result!)[0];
  const ageGender = [...(ad.last_insights?.age_gender ?? [])].sort((a, b) => b.results - a.results);
  const hasMeta = !!(ad.structure.instagram || ad.structure.facebook);
  // Erişimde kişi başı maliyet çok küçük; 1000 kişi başına göster.
  const per = ad.goal === "reach" ? 1000 : 1;
  const perLabel = ad.goal === "reach" ? "1000 kişi başı" : "Sonuç başı";
  const costOf = (spend: number, results: number) => (results > 0 ? (spend / results) * per : null);

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
        <Link href="/campaigns" className="hover:underline">
          ← Kampanyalar
        </Link>
        <Link href={adSourcePath(ad)} className="text-indigo-600 underline">
          reklam içeriği
        </Link>
        <span>{fmt(ad.created_at)}</span>
      </div>

      <Card title={AD_STATUS[ad.status]}>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-gray-500">Hedef: </dt>
            <dd className="inline">{GOAL_LABELS[ad.goal]}</dd>
          </div>
          <div>
            <dt className="inline text-gray-500">Kitleler: </dt>
            <dd className="inline">{ad.audience_names.join(", ")}</dd>
          </div>
          <div>
            <dt className="inline text-gray-500">Bütçe: </dt>
            <dd className="inline">
              günlük {ad.daily_budget_try} TL × {ad.duration_days} gün = <b>en fazla {total} TL</b>
            </dd>
          </div>
          <div>
            <dt className="inline text-gray-500">Dağılım: </dt>
            <dd className="inline">
              Instagram ≈{ig} TL/gün (%{ad.instagram_share}) · Facebook ≈{ad.daily_budget_try - ig} TL/gün
            </dd>
          </div>
          {ad.frequency_cap && (
            <div>
              <dt className="inline text-gray-500">Sıklık sınırı: </dt>
              <dd className="inline">kişi başı 7 günde en fazla {ad.frequency_cap} gösterim</dd>
            </div>
          )}
          {ad.end_time && (
            <div>
              <dt className="inline text-gray-500">Bitiş: </dt>
              <dd className="inline">{fmt(ad.end_time)}</dd>
            </div>
          )}
        </dl>
        {ad.error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{ad.error}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          {(ad.status === "paused_ready" || ad.status === "paused") && (
            <form action={activateAd} className="w-full space-y-2 rounded-lg bg-amber-50 p-3 text-sm">
              <input type="hidden" name="adId" value={ad.id} />
              <input type="hidden" name="from" value={from} />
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
              <SubmitButton variant="secondary" pendingText="…">
                ⏸ Durdur
              </SubmitButton>
            </form>
          )}
          {ad.status === "error" && (
            <form action={retryAd}>
              <input type="hidden" name="adId" value={ad.id} />
              <input type="hidden" name="from" value={from} />
              <SubmitButton variant="secondary" pendingText="Tekrar deneniyor…">
                Tekrar dene
              </SubmitButton>
            </form>
          )}
        </div>
      </Card>

      {hasMeta && (
        <Card
          title="Sonuçlar"
          actions={
            <form action={refreshInsights}>
              <input type="hidden" name="adId" value={ad.id} />
              <input type="hidden" name="from" value={from} />
              <SubmitButton variant="secondary" pendingText="Meta'dan alınıyor…">
                Sonuçları getir
              </SubmitButton>
            </form>
          }
        >
          {!rows.length ? (
            <p className="text-sm text-gray-500">Henüz sonuç yok. Reklam başladıktan birkaç saat sonra &quot;Sonuçları getir&quot;e basın.</p>
          ) : (
            <>
              <p className="mb-2 text-xs text-gray-500">
                Son güncelleme: {ad.insights_at ? fmt(ad.insights_at) : "—"} · Sonuç = {RESULT_LABELS[ad.goal]}
              </p>
              {best && (
                <p className="mb-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">
                  En verimli: <b>{best.audience_name}</b> ({best.platform === "instagram" ? "Instagram" : "Facebook"}) — {perLabel.toLocaleLowerCase("tr")} {tl(best.cost_per_result! * per)}
                </p>
              )}
              <ResultTable rows={rows} per={per} perLabel={perLabel} />

              {ageGender.length > 0 && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-medium">Yaş ve cinsiyet kırılımı</summary>
                  <table className="mt-2 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-gray-500">
                      <tr>
                        <th className="py-1 pr-3">Yaş</th>
                        <th className="py-1 pr-3">Cinsiyet</th>
                        <th className="py-1 pr-3">Harcama</th>
                        <th className="py-1 pr-3">Sonuç</th>
                        <th className="py-1">{perLabel}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ageGender.map((g) => (
                        <tr key={`${g.age}${g.gender}`} className="border-t border-gray-100">
                          <td className="py-1 pr-3">{g.age}</td>
                          <td className="py-1 pr-3">{GENDER[g.gender] ?? g.gender}</td>
                          <td className="py-1 pr-3">{tl(g.spend)}</td>
                          <td className="py-1 pr-3">{num(g.results)}</td>
                          <td className="py-1">{tl(costOf(g.spend, g.results))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </>
          )}
        </Card>
      )}

      {rows.length > 0 && (
        <Card
          title="Öneriler"
          actions={
            integrationStatus().anthropic ? (
              <form action={analyzeAd}>
                <input type="hidden" name="adId" value={ad.id} />
                <input type="hidden" name="from" value={from} />
                <SubmitButton variant="secondary" pendingText="Claude inceliyor…">
                  ✨ Claude yorumlasın
                </SubmitButton>
              </form>
            ) : undefined
          }
        >
          {ad.recommendations ? (
            <p className="whitespace-pre-wrap text-sm">{ad.recommendations}</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
              <li>Sonuç başı maliyeti en düşük kitleyi bir sonraki kampanyada mutlaka tekrar seçin.</li>
              <li>Sıklığı 3&apos;ü geçen kitlede insanlar reklamı çok görmüş demektir: yeni içerik kullanın veya yarıçapı genişletin.</li>
              <li>Yaş/cinsiyet kırılımında öne çıkan grubu, kitlenin yaş aralığına yansıtın (Kitleler → düzenle).</li>
              <li>1000 gösterimin altındaki sonuçlara göre karar vermeyin; birkaç gün bekleyin.</li>
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

function ResultTable({ rows, per, perLabel }: { rows: InsightRow[]; per: number; perLabel: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-gray-500">
          <tr>
            <th className="py-1 pr-3">Kitle</th>
            <th className="py-1 pr-3">Platform</th>
            <th className="py-1 pr-3">Harcama</th>
            <th className="py-1 pr-3">Erişim</th>
            <th className="py-1 pr-3">Sıklık</th>
            <th className="py-1 pr-3">Tıklama</th>
            <th className="py-1 pr-3">Sonuç</th>
            <th className="py-1">{perLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.platform + r.audience_id} className="border-t border-gray-100">
              <td className="py-1 pr-3 font-medium">{r.audience_name}</td>
              <td className="py-1 pr-3">{r.platform === "instagram" ? "Instagram" : "Facebook"}</td>
              <td className="py-1 pr-3">{tl(r.spend)}</td>
              <td className="py-1 pr-3">{num(r.reach)}</td>
              <td className={`py-1 pr-3 ${r.frequency > 3 ? "text-amber-700" : ""}`}>{num(r.frequency)}</td>
              <td className="py-1 pr-3">{num(r.clicks)}</td>
              <td className="py-1 pr-3">{num(r.results)}</td>
              <td className="py-1">{tl(r.cost_per_result == null ? null : r.cost_per_result * per)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
