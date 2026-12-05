import { audit, errorMessage } from "@/lib/data";
import { requireEnv } from "@/lib/env";
import { maybeAutoGenerate, pollInProgress, resumePublications } from "@/lib/pipeline";

export const maxDuration = 300;

// Vercel Cron günde bir kez çağırır ve "Authorization: Bearer <CRON_SECRET>" gönderir.
export async function GET(request: Request) {
  const secret = requireEnv("CRON_SECRET");
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Yetkisiz" }, { status: 401 });
  }

  const report: Record<string, unknown> = {};
  try {
    report.poll = await pollInProgress("cron");
  } catch (e) {
    report.pollError = errorMessage(e);
  }
  try {
    await resumePublications("cron");
  } catch (e) {
    report.publishError = errorMessage(e);
  }
  try {
    report.auto = await maybeAutoGenerate();
  } catch (e) {
    report.autoError = errorMessage(e);
  }
  await audit("cron", "cron.daily", null, report);
  return Response.json({ ok: true, ...report });
}
