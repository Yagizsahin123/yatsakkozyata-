import Link from "next/link";
import { AD_STATUS } from "@/components/AdPanels";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { GOAL_LABELS, type AdCampaign } from "@/lib/data";
import { db } from "@/lib/supabase";

const fmt = (d: string) => new Date(d).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });

export default async function Campaigns({ searchParams }: PageProps<"/campaigns">) {
  const sp = await searchParams;
  const { data } = await db().from("ad_campaigns").select("*").order("created_at", { ascending: false }).limit(100);
  const ads = (data ?? []) as AdCampaign[];
  const activeDaily = ads.filter((a) => a.status === "active").reduce((t, a) => t + a.daily_budget_try, 0);

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />
      <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 px-4 py-3 text-sm text-indigo-900">
        Kampanya kurmak için bir <Link href="/posts" className="underline">paylaşımı</Link> açın (onaylı olmalı) ve en alttaki
        &quot;Reklam kampanyası&quot; bölümünü kullanın. Hedeflenecek kitleleri <Link href="/audiences" className="underline">Kitleler</Link>{" "}
        sayfasında yönetirsiniz.
      </div>
      <Card title="Kampanyalar">
        <p className="mb-3 text-sm text-gray-600">
          Yayındaki kampanyaların toplam günlük bütçe üst sınırı: <b>{activeDaily} TL/gün</b>
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-gray-500">
              <tr>
                <th className="py-2 pr-3">Tarih</th>
                <th className="py-2 pr-3">Durum</th>
                <th className="py-2 pr-3">Hedef / kitleler</th>
                <th className="py-2 pr-3">Bütçe</th>
                <th className="py-2 pr-3">Harcanan</th>
              </tr>
            </thead>
            <tbody>
              {ads.map((a) => (
                <tr key={a.id} className="border-t border-gray-100 align-top hover:bg-gray-50">
                  <td className="py-2 pr-3">
                    <Link href={`/campaigns/${a.id}`} className="text-indigo-600 underline">
                      {fmt(a.created_at)}
                    </Link>
                  </td>
                  <td className={`py-2 pr-3 ${a.status === "active" ? "font-semibold text-red-700" : ""}`}>{AD_STATUS[a.status]}</td>
                  <td className="py-2 pr-3">
                    {GOAL_LABELS[a.goal].split(" (")[0]}
                    <div className="text-xs text-gray-500">{a.audience_names.join(", ")}</div>
                  </td>
                  <td className="py-2 pr-3">
                    {a.daily_budget_try} TL × {a.duration_days} g
                    <div className="text-xs text-gray-500">
                      IG %{a.instagram_share} · FB %{100 - a.instagram_share}
                    </div>
                  </td>
                  <td className="py-2 pr-3">{a.last_spend != null ? `${a.last_spend.toFixed(2)} ${a.currency ?? ""}` : "—"}</td>
                </tr>
              ))}
              {!ads.length && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-gray-500">
                    Henüz kampanya yok.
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
