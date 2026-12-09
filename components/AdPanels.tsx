import { activateAd, createAd, pauseAd, refreshInsights, retryAd } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { AdCampaign, TargetingOption } from "@/lib/data";

const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export const AD_STATUS: Record<AdCampaign["status"], string> = {
  creating: "Hazırlanıyor",
  paused_ready: "Hazır — DURAKLATILMIŞ (harcama yok)",
  active: "YAYINDA (harcama yapıyor)",
  paused: "Durduruldu",
  error: "Hata",
};
export const GENDER: Record<string, string> = { all: "Tümü", female: "Kadın", male: "Erkek" };
export const OBJECTIVE: Record<string, string> = { awareness: "Erişim / bilinirlik", traffic: "Web/harita trafiği" };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-700">{label}</span>
      {children}
    </label>
  );
}

/** Hedefleme + bütçe formu. Gönderildiğinde Meta'da DURAKLATILMIŞ reklam kurar. */
export function TargetingForm({
  source,
  id,
  o,
  hasWebsite,
  instagramShare,
}: {
  source: "generation" | "post";
  id: string;
  o?: TargetingOption;
  hasWebsite: boolean;
  instagramShare: number;
}) {
  return (
    <form action={createAd} className={`space-y-2 rounded-lg border p-3 text-sm ${o?.selected ? "border-emerald-400" : "border-gray-200"}`}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="optionId" value={o?.id ?? ""} />
      <div className="font-medium">{o?.label ?? "Hedefleme ve bütçe"}</div>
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
      <p className="text-xs text-gray-500">
        Bütçe dağılımı: Instagram %{instagramShare} · Facebook %{100 - instagramShare} (Ayarlar&apos;dan değiştirilebilir)
      </p>
      <SubmitButton variant="secondary" className="w-full" pendingText="Meta'da hazırlanıyor (1-3 dk)…">
        Reklamı hazırla (duraklatılmış)
      </SubmitButton>
    </form>
  );
}

export function AdBox({ ad, from }: { ad: AdCampaign; from: string }) {
  const total = ad.daily_budget_try * ad.duration_days;
  const ig = Math.round((ad.daily_budget_try * ad.instagram_share) / 100);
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
      <p className="text-xs text-gray-600">
        Günlük dağılım: Instagram ≈{ig} TL (%{ad.instagram_share}) · Facebook ≈{ad.daily_budget_try - ig} TL (%{100 - ad.instagram_share})
      </p>
      {ad.last_spend != null && (
        <p className="text-xs text-gray-600">
          Şu ana kadar harcanan: {ad.last_spend} {ad.currency ?? ""}
        </p>
      )}
      {ad.error && <p className="mt-1 text-red-700">{ad.error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {(ad.status === "paused_ready" || ad.status === "paused") && (
          <form action={activateAd} className="w-full space-y-2 rounded-lg bg-amber-50 p-3">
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
            <SubmitButton
              variant="danger"
              pendingText="Başlatılıyor…"
              confirm={`Reklam başlatılacak ve en fazla ${total} TL harcanabilecek. Onaylıyor musunuz?`}
            >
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
        {ad.meta_campaign_id && (
          <form action={refreshInsights}>
            <input type="hidden" name="adId" value={ad.id} />
            <input type="hidden" name="from" value={from} />
            <SubmitButton variant="secondary" pendingText="…">
              Harcamayı getir
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
