"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  browseAction,
  estimateSpecAction,
  saveAudienceAction,
  searchGeoAction,
  searchInterestsAction,
  suggestInterestsAction,
} from "@/app/actions";

type Place = { type: string; key: string; name: string; radius_km?: number; region?: string };
type Detailed = { kind: "interests" | "behaviors" | "life_events"; id: string; name: string; size_lower?: number; size_upper?: number };
type CustomRef = { meta_id: string; name: string };
export type EditorSpec = {
  geo: { mode: "radius"; radius_km: number } | { mode: "places"; places: Place[] };
  age_min: number;
  age_max: number;
  gender: "all" | "female" | "male";
  detailed: Detailed[];
  include_custom: CustomRef[];
  exclude_custom: CustomRef[];
  advantage: boolean;
};

const input = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const KIND_LABEL: Record<Detailed["kind"], string> = { interests: "İlgi alanı", behaviors: "Davranış", life_events: "Yaşam olayı" };
const TYPE_LABEL: Record<string, string> = { region: "İl", city: "İlçe/Şehir", subcity: "Semt", neighborhood: "Mahalle", zip: "Posta kodu" };

function size(lo?: number, hi?: number) {
  const n = hi || lo;
  if (!n) return "";
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} Mn` : n >= 1000 ? `${Math.round(n / 1000)} B` : String(n);
}

export function AudienceEditor({
  id,
  initialName,
  initialDescription,
  initialSpec,
  customAudiences,
}: {
  id?: string;
  initialName: string;
  initialDescription: string;
  initialSpec: EditorSpec;
  customAudiences: CustomRef[];
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [spec, setSpec] = useState<EditorSpec>(initialSpec);
  const [err, setErr] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // aramalar
  const [geoQ, setGeoQ] = useState("");
  const [geoRes, setGeoRes] = useState<Place[]>([]);
  const [intQ, setIntQ] = useState("");
  const [intRes, setIntRes] = useState<Detailed[]>([]);
  const [browse, setBrowse] = useState<{ cls: "life_events" | "behaviors"; items: Detailed[]; filter: string } | null>(null);

  const set = (patch: Partial<EditorSpec>) => setSpec((s) => ({ ...s, ...patch }));
  const run = <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, onOk: (d: T) => void) =>
    start(async () => {
      setErr(null);
      const r = await fn();
      if (r.ok) onOk(r.data);
      else setErr(r.error);
    });

  const places = spec.geo.mode === "places" ? spec.geo.places : [];
  const addPlace = (p: Place) =>
    set({ geo: { mode: "places", places: [...places.filter((x) => x.key !== p.key), { type: p.type, key: p.key, name: p.name }] } });
  const removePlace = (key: string) => {
    const rest = places.filter((x) => x.key !== key);
    set({ geo: rest.length ? { mode: "places", places: rest } : { mode: "radius", radius_km: 5 } });
  };
  const addDetailed = (d: Detailed) => set({ detailed: [...spec.detailed.filter((x) => x.id !== d.id), d] });
  const removeDetailed = (id: string) => set({ detailed: spec.detailed.filter((x) => x.id !== id) });
  const toggleCustom = (which: "include_custom" | "exclude_custom", c: CustomRef) => {
    const cur = spec[which];
    const other = which === "include_custom" ? "exclude_custom" : "include_custom";
    set({
      [which]: cur.some((x) => x.meta_id === c.meta_id) ? cur.filter((x) => x.meta_id !== c.meta_id) : [...cur, c],
      [other]: spec[other].filter((x) => x.meta_id !== c.meta_id),
    } as Partial<EditorSpec>);
  };

  return (
    <div className="space-y-5 text-sm">
      {err && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800">{err}</div>}

      <section className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="font-medium">Kitle adı</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={input} placeholder="Örn. Ataşehir + Kadıköy ev ilgisi" />
        </label>
        <label className="block">
          <span className="font-medium">Açıklama (isteğe bağlı)</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={input} />
        </label>
      </section>

      {/* BÖLGE */}
      <section className="rounded-xl border border-gray-200 p-4">
        <h3 className="mb-2 font-semibold">📍 Bölge</h3>
        <div className="mb-3 flex gap-4">
          <label className="flex items-center gap-2">
            <input type="radio" checked={spec.geo.mode === "radius"} onChange={() => set({ geo: { mode: "radius", radius_km: 5 } })} /> Mağaza çevresi (yarıçap)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={spec.geo.mode === "places"}
              onChange={() => spec.geo.mode !== "places" && setGeoRes([])}
              disabled={spec.geo.mode !== "places" && !places.length}
            />{" "}
            Semt / ilçe seçimi
          </label>
        </div>
        {spec.geo.mode === "radius" && (
          <label className="block">
            <span>
              Yarıçap: <b>{spec.geo.radius_km} km</b>
            </span>
            <input
              type="range"
              min={1}
              max={40}
              step={1}
              value={spec.geo.radius_km}
              onChange={(e) => set({ geo: { mode: "radius", radius_km: Number(e.target.value) } })}
              className="w-full"
            />
            <span className="text-xs text-gray-500">Mağazanın konumu Ayarlar&apos;daki enlem/boylamdır. Bu bölgede yaşayanlar veya son zamanlarda bulunanlar.</span>
          </label>
        )}
        <div className="mt-3">
          <div className="flex gap-2">
            <input
              value={geoQ}
              onChange={(e) => setGeoQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), geoQ.trim() && run(() => searchGeoAction(geoQ.trim()), setGeoRes))}
              className={input}
              placeholder="Semt/ilçe ara: Kadıköy, Ataşehir, Üsküdar, 34742…"
            />
            <button
              type="button"
              disabled={pending || !geoQ.trim()}
              onClick={() => run(() => searchGeoAction(geoQ.trim()), setGeoRes)}
              className="rounded-lg border border-gray-300 px-3 hover:bg-gray-50 disabled:opacity-50"
            >
              Ara
            </button>
          </div>
          {geoRes.length > 0 && (
            <ul className="mt-2 max-h-48 overflow-auto rounded-lg border border-gray-200">
              {geoRes.map((g) => (
                <li key={g.key} className="flex items-center justify-between border-b border-gray-100 px-3 py-1.5 last:border-0">
                  <span>
                    {g.name} <span className="text-xs text-gray-500">{TYPE_LABEL[g.type] ?? g.type}{g.region ? ` · ${g.region}` : ""}</span>
                  </span>
                  <button type="button" onClick={() => addPlace(g)} className="text-indigo-600 hover:underline">
                    + Ekle
                  </button>
                </li>
              ))}
            </ul>
          )}
          {places.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {places.map((p) => (
                <span key={p.key} className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-3 py-1 text-indigo-900">
                  {p.name}
                  <button type="button" onClick={() => removePlace(p.key)} className="text-indigo-500 hover:text-indigo-900" aria-label="kaldır">
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <p className="mt-1 text-xs text-gray-500">Semt eklediğinizde yarıçap yerine seçili semtler hedeflenir. Hepsini kaldırırsanız yarıçapa döner.</p>
        </div>
      </section>

      {/* DEMOGRAFİ */}
      <section className="rounded-xl border border-gray-200 p-4">
        <h3 className="mb-2 font-semibold">👥 Yaş ve cinsiyet</h3>
        <div className="grid grid-cols-3 gap-3">
          <label>
            Yaş (min)
            <input type="number" min={18} max={65} value={spec.age_min} onChange={(e) => set({ age_min: Number(e.target.value) })} className={input} />
          </label>
          <label>
            Yaş (maks)
            <input type="number" min={18} max={65} value={spec.age_max} onChange={(e) => set({ age_max: Number(e.target.value) })} className={input} />
          </label>
          <label>
            Cinsiyet
            <select value={spec.gender} onChange={(e) => set({ gender: e.target.value as EditorSpec["gender"] })} className={input}>
              <option value="all">Tümü</option>
              <option value="female">Kadın</option>
              <option value="male">Erkek</option>
            </select>
          </label>
        </div>
      </section>

      {/* DETAYLI HEDEFLEME */}
      <section className="rounded-xl border border-gray-200 p-4">
        <h3 className="mb-1 font-semibold">🎯 İlgi alanları, davranışlar, yaşam olayları (anahtar kelimeler)</h3>
        <p className="mb-2 text-xs text-gray-500">
          Meta, Google gibi arama kelimesiyle değil ilgi alanlarıyla çalışır. Bir kelime yazın, Meta&apos;daki karşılıklarını seçin. Seçilenlerden
          <b> herhangi birine</b> uyan kişiler hedeflenir. Boş bırakırsanız Meta bölgedeki en uygun kişileri kendisi bulur.
        </p>
        <div className="flex gap-2">
          <input
            value={intQ}
            onChange={(e) => setIntQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), intQ.trim() && run(() => searchInterestsAction(intQ.trim()), setIntRes))}
            className={input}
            placeholder="yatak, mobilya, uyku, ev dekorasyonu, düğün…"
          />
          <button
            type="button"
            disabled={pending || !intQ.trim()}
            onClick={() => run(() => searchInterestsAction(intQ.trim()), setIntRes)}
            className="rounded-lg border border-gray-300 px-3 hover:bg-gray-50 disabled:opacity-50"
          >
            Ara
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending || !spec.detailed.some((d) => d.kind === "interests")}
            onClick={() => run(() => suggestInterestsAction(spec.detailed.filter((d) => d.kind === "interests").map((d) => d.name)), setIntRes)}
            className="rounded-lg border border-gray-300 px-3 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
          >
            Seçtiklerime benzer öner
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => browseAction("life_events"), (items) => setBrowse({ cls: "life_events", items, filter: "" }))}
            className="rounded-lg border border-gray-300 px-3 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
          >
            Yaşam olaylarını listele
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => browseAction("behaviors"), (items) => setBrowse({ cls: "behaviors", items, filter: "" }))}
            className="rounded-lg border border-gray-300 px-3 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
          >
            Davranışları listele
          </button>
        </div>
        {intRes.length > 0 && (
          <ul className="mt-2 max-h-56 overflow-auto rounded-lg border border-gray-200">
            {intRes.map((d) => (
              <li key={d.id} className="flex items-center justify-between border-b border-gray-100 px-3 py-1.5 last:border-0">
                <span>
                  {d.name} <span className="text-xs text-gray-500">{size(d.size_lower, d.size_upper)} kişi</span>
                </span>
                <button type="button" onClick={() => addDetailed(d)} className="text-indigo-600 hover:underline">
                  + Ekle
                </button>
              </li>
            ))}
          </ul>
        )}
        {browse && (
          <div className="mt-2 rounded-lg border border-gray-200 p-2">
            <div className="mb-1 flex items-center gap-2">
              <input
                value={browse.filter}
                onChange={(e) => setBrowse({ ...browse, filter: e.target.value })}
                placeholder={`${browse.cls === "life_events" ? "Yaşam olayı" : "Davranış"} filtrele…`}
                className={input}
              />
              <button type="button" onClick={() => setBrowse(null)} className="px-2 text-gray-500">
                ×
              </button>
            </div>
            <ul className="max-h-56 overflow-auto">
              {browse.items
                .filter((d) => d.name.toLocaleLowerCase("tr").includes(browse.filter.toLocaleLowerCase("tr")))
                .map((d) => (
                  <li key={d.id} className="flex items-center justify-between border-b border-gray-100 px-2 py-1 last:border-0">
                    <span>
                      {d.name} <span className="text-xs text-gray-500">{size(d.size_lower, d.size_upper)}</span>
                    </span>
                    <button type="button" onClick={() => addDetailed(d)} className="text-indigo-600 hover:underline">
                      + Ekle
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        )}
        {spec.detailed.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {spec.detailed.map((d) => (
              <span key={d.id} className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-emerald-900">
                <span className="text-xs text-emerald-700">{KIND_LABEL[d.kind]}:</span> {d.name}
                <button type="button" onClick={() => removeDetailed(d.id)} className="text-emerald-600 hover:text-emerald-900" aria-label="kaldır">
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* ÖZEL KİTLELER */}
      <section className="rounded-xl border border-gray-200 p-4">
        <h3 className="mb-1 font-semibold">🔥 Sizi tanıyanlar (özel kitleler)</h3>
        {customAudiences.length ? (
          <ul className="space-y-1">
            {customAudiences.map((c) => (
              <li key={c.meta_id} className="flex flex-wrap items-center gap-4">
                <span className="min-w-48 font-medium">{c.name}</span>
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={spec.include_custom.some((x) => x.meta_id === c.meta_id)} onChange={() => toggleCustom("include_custom", c)} /> Hedefle
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={spec.exclude_custom.some((x) => x.meta_id === c.meta_id)} onChange={() => toggleCustom("exclude_custom", c)} /> Hariç tut
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-gray-500">Henüz yok. Kitleler sayfasındaki &quot;Sıcak kitle&quot; stratejisi bunu otomatik oluşturur.</p>
        )}
        <p className="mt-1 text-xs text-gray-500">İpucu: Yeni müşteri bulmak için kurduğunuz kitlelerde &quot;Etkileşimde bulunanlar&quot;ı hariç tutun; onlara ayrı bir sıcak kitle kampanyasıyla ulaşın.</p>
      </section>

      <section className="rounded-xl border border-gray-200 p-4">
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={spec.advantage} onChange={(e) => set({ advantage: e.target.checked })} className="mt-1" />
          <span>
            <b>Meta kitleyi genişletebilsin (Advantage+ kitle)</b>
            <span className="block text-xs text-gray-500">
              Açıkken yaş ve ilgi alanları birer öneri olur; Meta daha iyi sonuç vereceğini düşündüğü kişilere de gösterebilir. Bölge asla genişlemez.
              Kapalıyken yalnızca tam seçtiğiniz kişiler.
            </span>
          </span>
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => estimateSpecAction(spec), (d) => setEstimate(`${size(d.lower)} – ${size(d.upper)} kişi`))}
          className="rounded-lg border border-gray-300 px-4 py-2 hover:bg-gray-50 disabled:opacity-50"
        >
          Kitle büyüklüğünü hesapla
        </button>
        {estimate && <span className="font-medium text-indigo-800">≈ {estimate}</span>}
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(
              () => saveAudienceAction({ id, name, description, spec }),
              () => router.push(`/audiences?msg=${encodeURIComponent("Kitle kaydedildi.")}`),
            )
          }
          className="ml-auto rounded-lg bg-indigo-600 px-5 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? "Lütfen bekleyin…" : "Kitleyi kaydet"}
        </button>
      </div>
    </div>
  );
}
