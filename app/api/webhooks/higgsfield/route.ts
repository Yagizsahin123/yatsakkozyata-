import { after } from "next/server";
import { audit, errorMessage } from "@/lib/data";
import { verifyWebhook } from "@/lib/higgsfield";
import { handleVideoResult } from "@/lib/pipeline";
import { db } from "@/lib/supabase";

export const maxDuration = 300;

// Higgsfield yanıtı 10 sn içinde bekliyor: imzayı doğrula, kaydet, hemen 200 dön;
// videoyu indirme/yükleme işini yanıt gönderildikten sonra yap (after).
export async function POST(request: Request) {
  const raw = await request.text();
  let event;
  try {
    event = verifyWebhook(raw, request.headers);
  } catch (e) {
    console.warn("Geçersiz Higgsfield webhook:", errorMessage(e));
    return Response.json({ error: "Geçersiz imza" }, { status: 400 });
  }
  if (!event?.request_id || !event.status) return Response.json({ error: "Beklenmeyen gövde" }, { status: 400 });

  const webhookId = request.headers.get("webhook-id");
  if (webhookId) {
    const { error } = await db().from("webhook_events").insert({ webhook_id: webhookId });
    if (error?.code === "23505") return Response.json({ ok: true, duplicate: true });
  }

  after(async () => {
    try {
      await handleVideoResult(event.request_id, event.status, event.payload?.video?.url, event.error, "webhook");
    } catch (e) {
      await audit("webhook", "webhook.process_error", null, { request_id: event.request_id, error: errorMessage(e) });
    }
  });
  return Response.json({ ok: true });
}
