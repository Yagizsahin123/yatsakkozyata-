// Sunucu açılınca bir kez çalışır. Panel kendi bilgisayarınızda çalışıyorsa
// (Vercel'de değilse) yerel zamanlayıcıyı başlatır.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.VERCEL) return; // Vercel'de vercel.json'daki cron kullanılır
  if (process.env.LOCAL_SCHEDULER === "false") return;
  const { startLocalScheduler } = await import("./lib/local-scheduler");
  startLocalScheduler();
}
