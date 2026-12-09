import Link from "next/link";
import { createAd } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { Audience } from "@/lib/audiences";
import { GOAL_LABELS, type AdCampaign, type AdGoal, type Settings } from "@/lib/data";

const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export const AD_STATUS: Record<AdCampaign["status"], string> = {
  creating: "Hazırlanıyor",
  paused_ready: "Hazır — DURAKLATILMIŞ (harcama yok)",
  active: "YAYINDA (harcama yapıyor)",
  paused: "Durduruldu",
  error: "Hata",
};

export function fmtSize(lo: number | null | undefined, hi: number | null | undefined): string {
  if (!lo && !hi) return "—";
  const f = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} Mn` : n >= 1000 ? `${Math.round(n / 1000)} B` : String(n));
  return lo && hi && lo !== hi ? `${f(lo)} – ${f(hi)}` : f((hi || lo)!);
}

/** Kampanya kurucu: kitle(ler), hedef, bütçe. Meta'da DURAKLATILMIŞ kurar. */
export function CampaignForm({
  source,
  id,
  isVideo,
  audiences,
  settings: s,
}: {
  source: "generation" | "post";
  id: string;
  isVideo: boolean;
  audiences: Audience[];
  settings: Settings;
}) {
  const goals: AdGoal[] = ["reach", "profile", ...(isVideo ? (["video_views"] as AdGoal[]) : []), ...(s.website_url ? (["traffic"] as AdGoal[]) : [])];
  if (!audiences.length) {
    return (
      <div className="rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">
        Henüz kayıtlı kitle yok. Önce{" "}
        <Link href="/audiences" className="text-indigo-600 underline">
          Kitleler
        </Link>{" "}
        sayfasından hazır stratejilerle birkaç kitle oluşturun (tek tık).
      </div>
    );
  }
  return (
    <form action={createAd} className="space-y-4 text-sm">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="source" value={source} />

      <fieldset>
        <legend className="mb-2 font-medium">1) Kitleler (1–5 tane; her biri ayrı test edilir)</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {audiences.map((a, i) => (
            <label key={a.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-2.5 hover:bg-gray-50 has-[:checked]:border-indigo-400 has-[:checked]:bg-indigo-50/40">
              <input type="checkbox" name="audience" value={a.id} defaultChecked={i < 2} className="mt-1" />
              <span>
                <span className="font-medium">{a.name}</span>
                <span className="block text-xs text-gray-500">~{fmtSize(a.est_lower, a.est_upper)} kişi</span>
              </span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-gray-500">
          Meta, her platformdaki bütçeyi bu kitleler arasında <b>en iyi sonuç verene otomatik kaydırır</b>. 2–3 kitle seçmek en iyi kitleyi
          bulmanın en hızlı yoludur.
        </p>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="font-medium">2) Hedef</span>
          <select name="goal" defaultValue="reach" className={input}>
            {goals.map((g) => (
              <option key={g} value={g}>
                {GOAL_LABELS[g]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-medium">Görülme sıklığı sınırı</span>
          <input name="frequency_cap" type="number" min={1} max={20} defaultValue={s.frequency_cap_default} className={input} />
          <span className="text-xs text-gray-500">Erişim/video hedefinde: kişi başına 7 günde en fazla kaç gösterim</span>
        </label>
        <label className="block">
          <span className="font-medium">3) Günlük toplam bütçe (TL)</span>
          <input name="daily_budget_try" type="number" min={1} max={s.max_daily_budget_try} defaultValue={Math.min(150, s.max_daily_budget_try)} className={input} />
        </label>
        <label className="block">
          <span className="font-medium">Süre (gün)</span>
          <input name="duration_days" type="number" min={1} max={s.max_campaign_days} defaultValue={7} className={input} />
        </label>
      </div>
      <p className="text-xs text-gray-500">
        Bütçe: Instagram %{s.instagram_budget_share} · Facebook %{100 - s.instagram_budget_share}. Limitler: günlük en fazla {s.max_daily_budget_try} TL,
        toplam en fazla {s.max_campaign_total_try} TL.
      </p>
      <SubmitButton pendingText="Meta'da kuruluyor (1-3 dk)…">Kampanyayı hazırla (duraklatılmış — harcama yok)</SubmitButton>
    </form>
  );
}

export function AdBox({ ad }: { ad: AdCampaign }) {
  const total = ad.daily_budget_try * ad.duration_days;
  return (
    <Link
      href={`/campaigns/${ad.id}`}
      className={`block rounded-lg border p-3 text-sm hover:bg-gray-50 ${ad.status === "active" ? "border-red-300 bg-red-50/40" : "border-gray-200"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>{AD_STATUS[ad.status]}</b>
        <span className="text-xs text-gray-500">{fmt(ad.created_at)}</span>
      </div>
      <p className="mt-1 text-gray-700">
        {GOAL_LABELS[ad.goal]} · {ad.audience_names.join(", ")} · günlük {ad.daily_budget_try} TL × {ad.duration_days} gün = en fazla {total} TL
      </p>
      {ad.last_spend != null && <p className="text-xs text-gray-600">Harcanan: {ad.last_spend.toFixed(2)} {ad.currency ?? ""}</p>}
      <span className="text-xs text-indigo-600 underline">Kampanyayı aç →</span>
    </Link>
  );
}
