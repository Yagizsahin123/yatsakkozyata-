import Link from "next/link";
import { pauseAd, refreshInsights } from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { adSourcePath, type AdCampaign } from "@/lib/data";
import { db } from "@/lib/supabase";

export const maxDuration = 60;

const LABEL: Record<AdCampaign["status"], string> = {
  creating: "Hazırlanıyor",
  paused_ready: "Duraklatılmış (hazır)",
  active: "YAYINDA",
  paused: "Durduruldu",
  error: "Hata",
};
const fmt = (d: string) => new Date(d).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });

export default async function Campaigns({ searchParams }: PageProps<"/campaigns">) {
  const sp = await searchParams;
  const { data } = await db().from("ad_campaigns").select("*").order("created_at", { ascending: false }).limit(100);
  const ads = (data ?? []) as AdCampaign[];
  const activeMax = ads.filter((a) => a.status === "active").reduce((t, a) => t + a.daily_budget_try, 0);

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <Card title="Reklamlar">
        <p className="mb-3 text-sm text-gray-600">
          Yayındaki reklamların toplam günlük bütçe üst sınırı: <b>{activeMax} TL/gün</b>
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-gray-500">
              <tr>
                <th className="py-2 pr-3">Tarih</th>
                <th className="py-2 pr-3">Durum</th>
                <th className="py-2 pr-3">Hedef</th>
                <th className="py-2 pr-3">Bütçe</th>
                <th className="py-2 pr-3">Harcanan</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {ads.map((a) => (
                <tr key={a.id} className="border-t border-gray-100 align-top">
                  <td className="py-2 pr-3">{fmt(a.created_at)}</td>
                  <td className={`py-2 pr-3 ${a.status === "active" ? "font-semibold text-red-700" : ""}`}>{LABEL[a.status]}</td>
                  <td className="py-2 pr-3">
                    {a.radius_km} km · {a.age_min}-{a.age_max}
                  </td>
                  <td className="py-2 pr-3">
                    {a.daily_budget_try} TL × {a.duration_days} g
                    <div className="text-xs text-gray-500">IG %{a.instagram_share} · FB %{100 - a.instagram_share}</div>
                  </td>
                  <td className="py-2 pr-3">{a.last_spend != null ? `${a.last_spend} ${a.currency ?? ""}` : "—"}</td>
                  <td className="space-x-1 py-2 whitespace-nowrap">
                    <Link href={adSourcePath(a)} className="text-indigo-600 underline">
                      içerik
                    </Link>
                    {a.meta_campaign_id && (
                      <form action={refreshInsights} className="inline">
                        <input type="hidden" name="adId" value={a.id} />
                        <input type="hidden" name="from" value="/campaigns" />
                        <SubmitButton variant="secondary" className="ml-2 px-2 py-0.5 text-xs" pendingText="…">
                          Harcama
                        </SubmitButton>
                      </form>
                    )}
                    {a.status === "active" && (
                      <form action={pauseAd} className="inline">
                        <input type="hidden" name="adId" value={a.id} />
                        <input type="hidden" name="from" value="/campaigns" />
                        <SubmitButton variant="danger" className="ml-2 px-2 py-0.5 text-xs" pendingText="…">
                          Durdur
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {!ads.length && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-gray-500">
                    Henüz reklam yok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
