import Link from "next/link";
import { generateNow, refreshStatus } from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings, IN_PROGRESS, type Generation } from "@/lib/data";
import { integrationStatus } from "@/lib/env";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

const fmt = (d: string | Date) =>
  new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export default async function Dashboard({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const s = await getSettings();
  const integ = integrationStatus();

  const [{ data: pending }, { data: progress }, { data: lastGen }, { count: imageCount }, { data: logs }, { count: activeAds }] =
    await Promise.all([
      db().from("generations").select("*").eq("status", "pending_approval").order("created_at", { ascending: false }),
      db().from("generations").select("*").in("status", IN_PROGRESS).order("created_at", { ascending: false }),
      db().from("generations").select("created_at").in("trigger", ["auto", "manual"]).order("created_at", { ascending: false }).limit(1),
      db().from("images").select("id", { count: "exact", head: true }).eq("active", true),
      db().from("audit_log").select("*").order("at", { ascending: false }).limit(12),
      db().from("ad_campaigns").select("id", { count: "exact", head: true }).eq("status", "active"),
    ]);

  const last = lastGen?.[0]?.created_at as string | undefined;
  const next = last ? new Date(new Date(last).getTime() + s.generation_interval_days * 86400000) : null;

  const missing = [
    !integ.anthropic && "Anthropic (Claude) anahtarı",
    !integ.higgsfield && "Higgsfield anahtarı",
    !integ.higgsfieldWebhook && "Higgsfield webhook sırrı",
    !integ.telegram && "Telegram bildirimi",
    !integ.metaPublish && "Meta (yayın)",
    !integ.metaAds && "Meta (reklam)",
    !integ.cron && "CRON_SECRET",
    !integ.appUrl && "APP_URL",
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />

      {missing.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Henüz yapılandırılmamış: {missing.join(", ")}. Ayrıntılar için <Link href="/settings" className="underline">Ayarlar</Link>.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Onay bekleyen" value={pending?.length ?? 0} highlight={(pending?.length ?? 0) > 0} />
        <Stat label="Üretimde" value={progress?.length ?? 0} />
        <Stat label="Aktif görsel" value={imageCount ?? 0} />
        <Stat label="Yayında reklam" value={activeAds ?? 0} />
      </div>

      <Card
        title="Otomatik üretim"
        actions={
          <div className="flex flex-wrap gap-2">
            <form action={refreshStatus}>
              <input type="hidden" name="from" value="/" />
              <SubmitButton variant="secondary" pendingText="Kontrol ediliyor…">Durumu yenile</SubmitButton>
            </form>
            <form action={generateNow}>
              <input type="hidden" name="from" value="/" />
              <SubmitButton pendingText="Başlatılıyor…">Şimdi üret</SubmitButton>
            </form>
          </div>
        }
      >
        <p className="text-sm text-gray-700">
          {s.auto_generation_enabled ? (
            <>
              Her <b>{s.generation_interval_days} günde</b> bir otomatik video üretilir.{" "}
              {next ? (
                <>
                  Sıradaki üretim: <b>{nextLabel(next)}</b>.
                </>
              ) : (
                "Henüz üretim yapılmadı; ilk kontrolde başlayacak."
              )}
            </>
          ) : (
            "Otomatik üretim kapalı (Ayarlar'dan açabilirsiniz)."
          )}
        </p>
        <p className="mt-1 text-xs text-gray-500">Otomatik üretim için panelin bilgisayarınızda açık olması gerekir. Onayınız olmadan hiçbir şey yayınlanmaz ve hiçbir reklam harcaması başlamaz.</p>
      </Card>

      {(pending?.length ?? 0) > 0 && (
        <Card title="Onayınızı bekleyenler">
          <GenList items={pending as Generation[]} />
        </Card>
      )}
      {(progress?.length ?? 0) > 0 && (
        <Card title="Üretimde">
          <GenList items={progress as Generation[]} />
        </Card>
      )}

      <Card title="Son işlemler">
        <ul className="divide-y divide-gray-100 text-sm">
          {(logs ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap gap-x-3 py-1.5">
              <span className="w-36 shrink-0 text-gray-500">{fmt(l.at)}</span>
              <span className="w-16 shrink-0 text-gray-500">{l.actor}</span>
              <span className="font-mono text-xs leading-5">{l.action}</span>
              {l.generation_id && (
                <Link href={`/content/${l.generation_id}`} className="text-xs leading-5 text-indigo-600 underline">
                  içerik
                </Link>
              )}
            </li>
          ))}
          {!logs?.length && <li className="py-2 text-gray-500">Henüz kayıt yok.</li>}
        </ul>
      </Card>
    </div>
  );
}

/** Saat hesabı render dışında: tarih geçtiyse bir sonraki günlük kontrolde üretilir. */
function nextLabel(next: Date): string {
  return next.getTime() < Date.now() ? "bir sonraki kontrolde (panel açıkken saatte bir)" : fmt(next);
}

function Stat({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm ${highlight ? "border-amber-300" : "border-gray-200"}`}>
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}

function GenList({ items }: { items: Generation[] }) {
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((g) => (
        <li key={g.id}>
          <Link href={`/content/${g.id}`} className="flex flex-wrap items-center gap-3 py-2 hover:bg-gray-50">
            <StatusBadge status={g.status} />
            <span className="line-clamp-1 flex-1 text-sm text-gray-700">{g.caption || "(metin hazırlanıyor)"}</span>
            <span className="text-xs text-gray-500">{fmt(g.created_at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
