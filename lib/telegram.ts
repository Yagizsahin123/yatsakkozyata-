import "server-only";
import { optionalEnv } from "./env";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Telegram bildirimi gönderir. Yapılandırılmamışsa sessizce atlar.
 * Bildirim başarısız olsa bile ana işlem durmaz.
 * Not: Telegram yalnızca bildirim içindir; onay her zaman panelden verilir.
 */
export async function notify(title: string, body: string, link?: string): Promise<void> {
  const token = optionalEnv("TELEGRAM_BOT_TOKEN");
  const chatId = optionalEnv("TELEGRAM_CHAT_ID");
  if (!token || !chatId) return;
  const text = [`<b>${escapeHtml(title)}</b>`, escapeHtml(body), link ? `\n${escapeHtml(link)}` : ""]
    .filter(Boolean)
    .join("\n");
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
      cache: "no-store",
    });
    if (!res.ok) console.error("Telegram hatası:", res.status, await res.text().catch(() => ""));
  } catch (e) {
    console.error("Telegram gönderilemedi:", e);
  }
}
