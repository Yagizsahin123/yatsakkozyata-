import "server-only";
import { z } from "zod";
import { audit, getSettings, type Settings } from "./data";
import * as meta from "./meta";
import { db, must } from "./supabase";

// ---------------------------------------------------------------------------
// Kitle tanımı (audiences.spec) — panelde düzenlenir, Meta hedeflemesine çevrilir
// ---------------------------------------------------------------------------
const GeoPlace = z.object({
  type: z.string(), // region | city | subcity | neighborhood | zip | ...
  key: z.string(),
  name: z.string(),
  radius_km: z.number().min(17).max(80).optional(), // yalnızca şehirlerde (Meta: 17-80 km)
});
const Detailed = z.object({
  kind: z.enum(["interests", "behaviors", "life_events"]),
  id: z.string(),
  name: z.string(),
  size_lower: z.number().optional(),
  size_upper: z.number().optional(),
});
const CustomRef = z.object({ meta_id: z.string(), name: z.string() });

export const AudienceSpec = z.object({
  geo: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("radius"), radius_km: z.number().min(1).max(80) }),
    z.object({ mode: z.literal("places"), places: z.array(GeoPlace).min(1).max(50) }),
  ]),
  age_min: z.number().int().min(18).max(65),
  age_max: z.number().int().min(18).max(65),
  gender: z.enum(["all", "female", "male"]),
  detailed: z.array(Detailed).max(50).default([]),
  include_custom: z.array(CustomRef).max(10).default([]),
  exclude_custom: z.array(CustomRef).max(10).default([]),
  advantage: z.boolean().default(false), // Meta kitleyi genişletebilir (konum asla genişlemez)
});
export type AudienceSpec = z.infer<typeof AudienceSpec>;

export type Audience = {
  id: string;
  name: string;
  description: string;
  preset: string | null;
  spec: AudienceSpec;
  est_lower: number | null;
  est_upper: number | null;
  est_at: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
};

// Arama sonucundaki konum türü → geo_locations alanı
const GEO_FIELD: Record<string, string> = {
  country: "countries",
  region: "regions",
  city: "cities",
  subcity: "subcities",
  neighborhood: "neighborhoods",
  zip: "zips",
  small_geo_area: "small_geo_areas",
  medium_geo_area: "medium_geo_areas",
  large_geo_area: "large_geo_areas",
};

/** Kitle tanımını Meta'nın targeting yapısına çevirir (platform: instagram | facebook | ikisi). */
export function buildTargeting(spec: AudienceSpec, s: Settings, platform?: meta.Platform): Record<string, unknown> {
  const t: Record<string, unknown> = {};

  if (spec.geo.mode === "radius") {
    t.geo_locations = {
      custom_locations: [{ latitude: s.store_lat, longitude: s.store_lng, radius: spec.geo.radius_km, distance_unit: "kilometer" }],
      location_types: ["home", "recent"],
    };
  } else {
    const geo: Record<string, unknown[]> = {};
    for (const p of spec.geo.places) {
      const field = GEO_FIELD[p.type] ?? "cities";
      if (field === "countries") {
        (geo.countries ??= []).push(p.key);
      } else if (field === "cities" && p.radius_km) {
        (geo.cities ??= []).push({ key: p.key, radius: p.radius_km, distance_unit: "kilometer" });
      } else {
        (geo[field] ??= []).push({ key: p.key });
      }
    }
    t.geo_locations = { ...geo, location_types: ["home", "recent"] };
  }

  if (spec.advantage) {
    // Advantage+ kitle: yaş bir öneri olur; Meta min yaşı 18-25, maks 65 ister.
    t.age_min = Math.min(25, Math.max(18, spec.age_min));
    t.age_max = 65;
    t.age_range = [spec.age_min, spec.age_max];
  } else {
    t.age_min = spec.age_min;
    t.age_max = spec.age_max;
  }
  if (spec.gender === "male") t.genders = [1];
  if (spec.gender === "female") t.genders = [2];

  if (spec.detailed.length) {
    const group: Record<string, { id: string; name: string }[]> = {};
    for (const d of spec.detailed) (group[d.kind] ??= []).push({ id: d.id, name: d.name });
    t.flexible_spec = [group]; // aynı grup içinde VEYA mantığı
  }
  if (spec.include_custom.length) t.custom_audiences = spec.include_custom.map((c) => ({ id: c.meta_id }));
  if (spec.exclude_custom.length) t.excluded_custom_audiences = spec.exclude_custom.map((c) => ({ id: c.meta_id }));
  if (platform) t.publisher_platforms = [platform];
  t.targeting_automation = { advantage_audience: spec.advantage ? 1 : 0 };
  return t;
}

/** Kitle büyüklüğünü Meta'dan tahmin ettirir ve kaydeder. */
export async function estimateAudience(id: string): Promise<{ lower: number; upper: number }> {
  const a = await getAudience(id);
  const est = await meta.reachEstimate(buildTargeting(a.spec, await getSettings()));
  await db()
    .from("audiences")
    .update({ est_lower: est.lower, est_upper: est.upper, est_at: new Date().toISOString() })
    .eq("id", id);
  return est;
}

export async function getAudience(id: string): Promise<Audience> {
  const a = must(await db().from("audiences").select("*").eq("id", id).single(), "Kitle bulunamadı") as Audience;
  return { ...a, spec: AudienceSpec.parse(a.spec) };
}

export async function saveAudience(o: { id?: string; name: string; description: string; spec: unknown; preset?: string | null }): Promise<string> {
  const spec = AudienceSpec.parse(o.spec);
  if (spec.age_min > spec.age_max) throw new Error("Minimum yaş, maksimum yaştan büyük olamaz.");
  if (!o.name.trim()) throw new Error("Kitleye bir ad verin.");
  const row = { name: o.name.trim().slice(0, 80), description: o.description.slice(0, 300), spec, updated_at: new Date().toISOString() };
  let id = o.id;
  if (id) {
    const { error } = await db().from("audiences").update(row).eq("id", id);
    if (error) throw new Error(error.message);
  } else {
    const r = must(
      await db().from("audiences").insert({ ...row, preset: o.preset ?? null }).select("id").single(),
      "Kitle kaydedilemedi",
    ) as { id: string };
    id = r.id;
  }
  await audit("admin", "audience.saved", null, { audience_id: id, name: row.name });
  // Tahmin başarısız olsa da kayıt kalsın (ör. Meta henüz bağlı değilse)
  try {
    await estimateAudience(id);
  } catch (e) {
    console.warn("Kitle tahmini alınamadı:", e instanceof Error ? e.message : e);
  }
  return id;
}

// ---------------------------------------------------------------------------
// Özel kitleler: etkileşimde bulunanlar + benzer kitle (bir kez oluşturulur)
// ---------------------------------------------------------------------------
type CustomRow = { id: string; kind: "engagers" | "lookalike"; name: string; meta_id: string; approx_count: number | null };

export async function ensureEngagers(): Promise<CustomRow> {
  const { data } = await db().from("meta_custom_audiences").select("*").eq("kind", "engagers").limit(1);
  if (data?.[0]) return data[0] as CustomRow;
  const metaId = await meta.createEngagersAudience(365);
  const row = must(
    await db()
      .from("meta_custom_audiences")
      .insert({ kind: "engagers", name: "Etkileşimde bulunanlar (365 gün)", meta_id: metaId, retention_days: 365 })
      .select("*")
      .single(),
    "Özel kitle kaydedilemedi",
  ) as CustomRow;
  await audit("admin", "custom_audience.created", null, { kind: "engagers", meta_id: metaId });
  return row;
}

export async function ensureLookalike(ratio = 0.01): Promise<CustomRow> {
  const { data } = await db().from("meta_custom_audiences").select("*").eq("kind", "lookalike").eq("ratio", ratio).limit(1);
  if (data?.[0]) return data[0] as CustomRow;
  const engagers = await ensureEngagers();
  const metaId = await meta.createLookalike(engagers.meta_id, ratio);
  const row = must(
    await db()
      .from("meta_custom_audiences")
      .insert({ kind: "lookalike", name: `Benzer kitle %${Math.round(ratio * 100)}`, meta_id: metaId, source_meta_id: engagers.meta_id, ratio })
      .select("*")
      .single(),
    "Benzer kitle kaydedilemedi",
  ) as CustomRow;
  await audit("admin", "custom_audience.created", null, { kind: "lookalike", meta_id: metaId });
  return row;
}

export async function refreshCustomAudienceSizes(): Promise<void> {
  const { data } = await db().from("meta_custom_audiences").select("*");
  for (const c of (data ?? []) as CustomRow[]) {
    try {
      const n = await meta.customAudienceSize(c.meta_id);
      await db().from("meta_custom_audiences").update({ approx_count: n }).eq("id", c.id);
    } catch (e) {
      console.warn("Özel kitle boyutu alınamadı:", e instanceof Error ? e.message : e);
    }
  }
}

// ---------------------------------------------------------------------------
// Hazır stratejiler — yerel mağaza için kanıtlanmış başlangıç kitleleri
// ---------------------------------------------------------------------------
export type PresetKey = "yakin_cevre" | "ev_uyku" | "yeni_ev" | "sicak" | "benzer";

export const PRESETS: Record<PresetKey, { name: string; description: string; needs: string }> = {
  yakin_cevre: {
    name: "Yakın çevre",
    description: "Mağazanın 5 km çevresinde yaşayan veya son zamanlarda bulunan 25-65 yaş herkes. İlgi alanı yok: Meta en uygun kişileri kendisi bulur.",
    needs: "",
  },
  ev_uyku: {
    name: "Ev ve uyku ilgisi",
    description: "12 km içinde yatak, mobilya, ev dekorasyonu ve uykuyla ilgilenenler.",
    needs: "",
  },
  yeni_ev: {
    name: "Yeni taşınan / yeni evli",
    description: "15 km içinde yakın zamanda taşınan, nişanlanan veya evlenenler — yatak alma ihtimali en yüksek grup.",
    needs: "Meta bu yaşam olaylarını her ülkede sunmayabilir.",
  },
  sicak: {
    name: "Sıcak kitle (sizi tanıyanlar)",
    description: "Son 365 günde Instagram profiliniz veya Facebook sayfanızla etkileşime girenler (25 km içinde). Genelde en ucuz sonuç buradan gelir.",
    needs: "Reklam hesabında Özel Kitle Koşulları'nın kabul edilmesi gerekir.",
  },
  benzer: {
    name: "Benzer kitle (%1)",
    description: "Sizinle etkileşime girenlere en çok benzeyen kişiler (15 km içinde). Sizi zaten tanıyanlar hariç tutulur.",
    needs: "Sıcak kitlede en az 100 kişi olmalı.",
  },
};

async function bestInterest(q: string): Promise<meta.DetailedResult | null> {
  const r = await meta.searchInterests(q);
  return r.find((x) => x.name.toLocaleLowerCase("tr") === q.toLocaleLowerCase("tr")) ?? r[0] ?? null;
}

export async function createPreset(key: PresetKey): Promise<string> {
  const p = PRESETS[key];
  let spec: AudienceSpec;
  switch (key) {
    case "yakin_cevre":
      spec = AudienceSpec.parse({ geo: { mode: "radius", radius_km: 5 }, age_min: 25, age_max: 65, gender: "all" });
      break;
    case "ev_uyku": {
      const words = ["Yatak", "Mobilya", "Ev dekorasyonu", "Uyku", "İç tasarım", "Ev eşyası"];
      const found = (await Promise.all(words.map(bestInterest))).filter(Boolean) as meta.DetailedResult[];
      const uniq = [...new Map(found.map((f) => [f.id, f])).values()];
      if (!uniq.length) throw new Error("Meta'da uygun ilgi alanı bulunamadı.");
      spec = AudienceSpec.parse({
        geo: { mode: "radius", radius_km: 12 },
        age_min: 25,
        age_max: 60,
        gender: "all",
        detailed: uniq.map((u) => ({ kind: "interests", id: u.id, name: u.name, size_lower: u.size_lower, size_upper: u.size_upper })),
      });
      break;
    }
    case "yeni_ev": {
      const all = await meta.browseCategory("life_events");
      const re = /(moved|relocat|taşın|engaged|nişan|newlywed|newly married|yeni evli|evlen)/i;
      const picks = all.filter((x) => re.test(x.name));
      if (!picks.length) throw new Error("Meta bu hesap için uygun yaşam olayı (taşınma/nişan/evlilik) sunmuyor.");
      spec = AudienceSpec.parse({
        geo: { mode: "radius", radius_km: 15 },
        age_min: 22,
        age_max: 50,
        gender: "all",
        detailed: picks.map((u) => ({ kind: "life_events", id: u.id, name: u.name, size_lower: u.size_lower, size_upper: u.size_upper })),
      });
      break;
    }
    case "sicak": {
      const e = await ensureEngagers();
      spec = AudienceSpec.parse({
        geo: { mode: "radius", radius_km: 25 },
        age_min: 18,
        age_max: 65,
        gender: "all",
        include_custom: [{ meta_id: e.meta_id, name: e.name }],
      });
      break;
    }
    case "benzer": {
      const l = await ensureLookalike(0.01);
      const e = await ensureEngagers();
      spec = AudienceSpec.parse({
        geo: { mode: "radius", radius_km: 15 },
        age_min: 22,
        age_max: 60,
        gender: "all",
        include_custom: [{ meta_id: l.meta_id, name: l.name }],
        exclude_custom: [{ meta_id: e.meta_id, name: e.name }],
      });
      break;
    }
  }
  return saveAudience({ name: p.name, description: p.description, spec, preset: key });
}

/** Kaydetmeden kitle büyüklüğü tahmini (düzenleyicide canlı gösterim için). */
export async function estimateSpec(spec: unknown): Promise<{ lower: number; upper: number }> {
  return meta.reachEstimate(buildTargeting(AudienceSpec.parse(spec), await getSettings()));
}
