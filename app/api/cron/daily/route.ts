import { audit, errorMessage } from "@/lib/data";
import { requireEnv } from "@/lib/env";
import { maybeAutoGenerate, pollInProgress, resumePostPublications, resumePublications } from "@/lib/pipeline";

export const maxDuration = 300;

// Vercel Cron günde bir kez çağırır ve "Authorization: Bearer <CRON_SECRET>" gönderir.
export async function GET(request: Request) {
  const secret = requireEnv("CRON_SECRET");
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Yetkisiz" }, { status: 401 });
  }

  // ?only=poll → yalnızca durum kontrolü (yerel zamanlayıcı 5 dk'da bir çağırır)
  const onlyPoll = new URL(request.url).searchParams.get("only") === "poll";
  const report: Record<string, unknown> = {};
  try {
    report.poll = await pollInProgress("cron");
  } catch (e) {
    report.pollError = errorMessage(e);
  }
  try {
    await resumePublications("cron");
    await resumePostPublications("cron");
  } catch (e) {
    report.publishError = errorMessage(e);
  }
  if (onlyPoll) return Response.json({ ok: true, ...report });
  try {
    report.auto = await maybeAutoGenerate();
  } catch (e) {
    report.autoError = errorMessage(e);
  }
  // Kayıt defterini doldurmamak için yalnızca bir şey olduysa yaz.
  const auto = report.auto as { started?: string } | undefined;
  if (auto?.started || report.pollError || report.publishError || report.autoError) {
    await audit("cron", "cron.run", null, report);
  }
  return Response.json({ ok: true, ...report });
}
