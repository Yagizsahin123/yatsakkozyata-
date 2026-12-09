import Link from "next/link";
import { createPresetAction, deleteAudience, refreshAudienceEstimate, toggleAudience } from "@/app/actions";
import { fmtSize } from "@/components/AdPanels";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { PRESETS, type Audience, type PresetKey } from "@/lib/audiences";
import { integrationStatus } from "@/lib/env";
import { db } from "@/lib/supabase";

export const maxDuration = 120;

function geoText(a: Audience): string {
  const g = a.spec.geo;
  return g.mode === "radius" ? `Mağaza çevresi ${g.radius_km} km` : g.places.map((p) => p.name).join(", ");
}

export default async function AudiencesPage({ searchParams }: PageProps<"/audiences">) {
  const sp = await searchParams;
  const [{ data }, { data: custom }] = await Promise.all([
    db().from("audiences").select("*").order("created_at"),
    db().from("meta_custom_audiences").select("*").order("created_at"),
  ]);
  const audiences = (data ?? []) as Audience[];
  const usedPresets = new Set(audiences.map((a) => a.preset).filter(Boolean));
  const metaOk = integrationStatus().metaAds;

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />

      <Card title="Hazır stratejiler — yerel mağaza için">
        {!metaOk && (
          <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
            Hazır stratejiler ve aramalar Meta&apos;dan canlı veri çeker; Meta reklam hesabı bağlandığında çalışır.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
            <div key={k} className="flex flex-col rounded-lg border border-gray-200 p-3 text-sm">
              <b>{PRESETS[k].name}</b>
              <p className="mt-1 flex-1 text-gray-600">{PRESETS[k].description}</p>
              {PRESETS[k].needs && <p className="mt-1 text-xs text-gray-500">Not: {PRESETS[k].needs}</p>}
              <form action={createPresetAction} className="mt-2">
                <input type="hidden" name="preset" value={k} />
                <SubmitButton variant={usedPresets.has(k) ? "secondary" : "primary"} className="w-full" pendingText="Meta'da hazırlanıyor…">
                  {usedPresets.has(k) ? "Bir tane daha oluştur" : "Oluştur"}
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-gray-500">
          Önerilen başlangıç: &quot;Yakın çevre&quot; + &quot;Ev ve uyku ilgisi&quot; + &quot;Sıcak kitle&quot;. Kampanyada birkaç kitle birlikte seçildiğinde
          Meta bütçeyi en iyi sonuç verene kaydırır; böylece hangi kitlenin işe yaradığını görürsünüz.
        </p>
      </Card>

      <Card
        title="Kitleleriniz"
        actions={
          <Link href="/audiences/new" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            + Yeni kitle
          </Link>
        }
      >
        <div className="space-y-3">
          {audiences.map((a) => (
            <div key={a.id} className={`rounded-lg border p-3 text-sm ${a.active ? "border-gray-200" : "border-gray-100 opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link href={`/audiences/${a.id}`} className="font-medium text-indigo-700 hover:underline">
                    {a.name}
                  </Link>
                  {!a.active && <span className="ml-2 text-xs text-gray-500">(pasif — kampanyada görünmez)</span>}
                  <p className="text-gray-600">
                    {geoText(a)} · {a.spec.age_min}-{a.spec.age_max} yaş
                    {a.spec.gender !== "all" && ` · ${a.spec.gender === "female" ? "Kadın" : "Erkek"}`}
                    {a.spec.advantage && " · Advantage+"}
                  </p>
                  {a.spec.detailed.length > 0 && (
                    <p className="text-xs text-gray-500">İlgi/olay: {a.spec.detailed.map((d) => d.name).join(", ")}</p>
                  )}
                  {(a.spec.include_custom.length > 0 || a.spec.exclude_custom.length > 0) && (
                    <p className="text-xs text-gray-500">
                      {a.spec.include_custom.length > 0 && `Hedef: ${a.spec.include_custom.map((c) => c.name).join(", ")} `}
                      {a.spec.exclude_custom.length > 0 && `Hariç: ${a.spec.exclude_custom.map((c) => c.name).join(", ")}`}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <div className="font-semibold">~{fmtSize(a.est_lower, a.est_upper)} kişi</div>
                  <div className="text-xs text-gray-500">Meta tahmini</div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link href={`/audiences/${a.id}`} className="rounded-lg border border-gray-300 px-3 py-1 hover:bg-gray-50">
                  Düzenle
                </Link>
                <form action={refreshAudienceEstimate}>
                  <input type="hidden" name="id" value={a.id} />
                  <SubmitButton variant="secondary" className="px-3 py-1" pendingText="…">
                    Büyüklüğü yenile
                  </SubmitButton>
                </form>
                <form action={toggleAudience}>
                  <input type="hidden" name="id" value={a.id} />
                  {!a.active && <input type="hidden" name="active" value="on" />}
                  <SubmitButton variant="secondary" className="px-3 py-1" pendingText="…">
                    {a.active ? "Pasif yap" : "Aktif yap"}
                  </SubmitButton>
                </form>
                <form action={deleteAudience}>
                  <input type="hidden" name="id" value={a.id} />
                  <SubmitButton variant="secondary" className="px-3 py-1 text-red-700" pendingText="…" confirm="Kitle silinsin mi?">
                    Sil
                  </SubmitButton>
                </form>
              </div>
            </div>
          ))}
          {!audiences.length && <p className="text-sm text-gray-500">Henüz kitle yok. Yukarıdan hazır bir stratejiyle başlayın.</p>}
        </div>
      </Card>

      {(custom ?? []).length > 0 && (
        <Card title="Meta özel kitleleriniz">
          <ul className="text-sm">
            {(custom ?? []).map((c) => (
              <li key={c.id} className="flex justify-between border-b border-gray-100 py-1.5 last:border-0">
                <span>{c.name}</span>
                <span className="text-gray-500">{c.approx_count != null ? `~${fmtSize(c.approx_count, c.approx_count)} kişi` : "boyut bekleniyor"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-gray-500">Meta bu kitleleri sürekli günceller; sayfanız ve Instagram&apos;ınızla etkileşime girenler otomatik eklenir.</p>
        </Card>
      )}
    </div>
  );
}
