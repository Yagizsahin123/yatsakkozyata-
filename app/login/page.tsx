import { login } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { err } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={login} className="w-full max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div>
          <h1 className="text-lg font-semibold">Yatsan Kozyatağı</h1>
          <p className="text-sm text-gray-500">İçerik ve reklam paneli</p>
        </div>
        {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Şifre hatalı.</p>}
        <label className="block text-sm">
          <span className="text-gray-700">Şifre</span>
          <input
            name="password"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
        <SubmitButton className="w-full" pendingText="Giriş yapılıyor…">Giriş yap</SubmitButton>
      </form>
    </main>
  );
}
