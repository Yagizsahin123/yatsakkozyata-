export function Flash({ msg, err }: { msg?: string | string[]; err?: string | string[] }) {
  const m = Array.isArray(msg) ? msg[0] : msg;
  const e = Array.isArray(err) ? err[0] : err;
  if (!m && !e) return null;
  return (
    <div
      className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
        e ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"
      }`}
    >
      {e ?? m}
    </div>
  );
}
