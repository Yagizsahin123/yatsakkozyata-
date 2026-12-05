import "server-only";
import type { Generation, Settings } from "./data";

/**
 * GÜVENLİK KURALI: Onaylanmamış içerik için hiçbir yayın veya reklam işlemi yapılamaz.
 * Yayın/reklam fonksiyonları bu kontrolden geçmeden çağrılmaz.
 */
export function assertApproved(g: Generation): void {
  if (g.status !== "approved" || !g.approved_at) {
    throw new Error("Bu içerik onaylanmadı. Onaysız içerik yayınlanamaz ve reklamı yapılamaz.");
  }
  if (!g.video_url) throw new Error("Bu içeriğin videosu yok.");
}

export type BudgetPlan = { daily_budget_try: number; duration_days: number };

/** Bütçe limitlerini sunucu tarafında zorunlu kılar. Aşılırsa hata fırlatır. */
export function assertBudget(plan: BudgetPlan, s: Settings): void {
  const { daily_budget_try: daily, duration_days: days } = plan;
  if (!Number.isInteger(daily) || daily <= 0) throw new Error("Günlük bütçe geçersiz.");
  if (!Number.isInteger(days) || days <= 0) throw new Error("Süre geçersiz.");
  if (daily > s.max_daily_budget_try) {
    throw new Error(`Günlük bütçe limiti aşıldı: ${daily} TL > ${s.max_daily_budget_try} TL (Ayarlar'dan değiştirilebilir).`);
  }
  if (days > s.max_campaign_days) {
    throw new Error(`Süre limiti aşıldı: ${days} gün > ${s.max_campaign_days} gün.`);
  }
  if (daily * days > s.max_campaign_total_try) {
    throw new Error(
      `Toplam bütçe limiti aşıldı: ${daily * days} TL > ${s.max_campaign_total_try} TL (Ayarlar'dan değiştirilebilir).`,
    );
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Claude'un önerdiği değerleri kesin limitlere sıkıştırır. */
export function clampTargeting<
  T extends { radius_km: number; age_min: number; age_max: number; daily_budget_try: number; duration_days: number },
>(o: T, s: Settings): T {
  const radius = Math.round(clamp(o.radius_km, 1, 80) * 10) / 10;
  let ageMin = Math.round(clamp(o.age_min, 18, 65));
  let ageMax = Math.round(clamp(o.age_max, 18, 65));
  if (ageMin > ageMax) [ageMin, ageMax] = [ageMax, ageMin];
  const days = Math.round(clamp(o.duration_days, 1, s.max_campaign_days));
  let daily = Math.round(clamp(o.daily_budget_try, 1, s.max_daily_budget_try));
  if (daily * days > s.max_campaign_total_try) daily = Math.max(1, Math.floor(s.max_campaign_total_try / days));
  return { ...o, radius_km: radius, age_min: ageMin, age_max: ageMax, duration_days: days, daily_budget_try: daily };
}
