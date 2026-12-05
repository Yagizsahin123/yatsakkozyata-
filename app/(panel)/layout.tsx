import Link from "next/link";
import { logout } from "@/app/actions";
import { requireAdmin } from "@/lib/auth";

const nav = [
  { href: "/", label: "Özet" },
  { href: "/content", label: "İçerikler" },
  { href: "/library", label: "Görseller" },
  { href: "/campaigns", label: "Reklamlar" },
  { href: "/settings", label: "Ayarlar" },
];

export default async function PanelLayout({ children }: LayoutProps<"/">) {
  await requireAdmin();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="font-semibold text-indigo-700">
            Yatsan Panel
          </Link>
          <nav className="flex flex-wrap gap-1 text-sm">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="rounded-md px-2.5 py-1.5 text-gray-700 hover:bg-gray-100">
                {n.label}
              </Link>
            ))}
          </nav>
          <form action={logout} className="ml-auto">
            <button className="text-sm text-gray-500 hover:text-gray-800">Çıkış</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
