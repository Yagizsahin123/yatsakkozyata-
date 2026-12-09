import Link from "next/link";
import { notFound } from "next/navigation";
import { AudienceEditor, type EditorSpec } from "@/components/AudienceEditor";
import { Card } from "@/components/Card";
import { getAudience } from "@/lib/audiences";
import { db } from "@/lib/supabase";

export const maxDuration = 60;

const UUID = /^[0-9a-f-]{36}$/i;
const EMPTY: EditorSpec = {
  geo: { mode: "radius", radius_km: 5 },
  age_min: 25,
  age_max: 65,
  gender: "all",
  detailed: [],
  include_custom: [],
  exclude_custom: [],
  advantage: false,
};

export default async function AudiencePage({ params }: PageProps<"/audiences/[id]">) {
  const { id } = await params;
  const isNew = id === "new";
  if (!isNew && !UUID.test(id)) notFound();
  const a = isNew ? null : await getAudience(id).catch(() => null);
  if (!isNew && !a) notFound();
  const { data: custom } = await db().from("meta_custom_audiences").select("meta_id,name").order("created_at");

  return (
    <div className="space-y-4">
      <Link href="/audiences" className="text-sm text-gray-500 hover:underline">
        ← Kitleler
      </Link>
      <Card title={isNew ? "Yeni kitle" : `Kitle: ${a!.name}`}>
        <AudienceEditor
          id={a?.id}
          initialName={a?.name ?? ""}
          initialDescription={a?.description ?? ""}
          initialSpec={(a?.spec as EditorSpec) ?? EMPTY}
          customAudiences={(custom ?? []) as { meta_id: string; name: string }[]}
        />
      </Card>
    </div>
  );
}
