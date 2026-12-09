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
