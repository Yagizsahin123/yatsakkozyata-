import Link from "next/link";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { STATUS_LABELS, type Generation, type GenerationStatus } from "@/lib/data";
import { db } from "@/lib/supabase";

const fmt = (d: string) => new Date(d).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

export default async function ContentList({ searchParams }: PageProps<"/content">) {
  const sp = await searchParams;
  const status = typeof sp.status === "string" && sp.status in STATUS_LABELS ? (sp.status as GenerationStatus) : null;
  let q = db().from("generations").select("*").order("created_at", { ascending: false }).limit(100);
  if (status) q = q.eq("status", status);
  const { data } = await q;
  const items = (data ?? []) as Generation[];
  const filters: (GenerationStatus | null)[] = [null, "pending_approval", "approved", "video_generating", "rejected", "failed"];

  return (
    <div className="space-y-4">
      <Flash msg={sp.msg} err={sp.err} />
      <div className="flex flex-wrap gap-2 text-sm">
        {filters.map((f) => (
          <Link
            key={f ?? "all"}
            href={f ? `/content?status=${f}` : "/content"}
            className={`rounded-full border px-3 py-1 ${status === f ? "border-indigo-600 bg-indigo-600 text-white" : "border-gray-300 bg-white"}`}
          >
            {f ? STATUS_LABELS[f] : "Tümü"}
          </Link>
        ))}
      </div>
      <Card>
        <ul className="divide-y divide-gray-100">
          {items.map((g) => (
            <li key={g.id}>
              <Link href={`/content/${g.id}`} className="flex flex-wrap items-center gap-3 py-2.5 hover:bg-gray-50">
                <StatusBadge status={g.status} />
                <span className="line-clamp-1 flex-1 text-sm">{g.caption || "(metin hazırlanıyor)"}</span>
                <span className="text-xs text-gray-500">
                  {g.trigger === "auto" ? "Otomatik" : g.trigger === "manual" ? "Elle" : "Yeniden"} · {fmt(g.created_at)}
                </span>
              </Link>
            </li>
          ))}
          {!items.length && <li className="py-6 text-center text-sm text-gray-500">Kayıt yok.</li>}
        </ul>
      </Card>
    </div>
  );
}
