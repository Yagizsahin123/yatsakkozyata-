"use client";

import { useState, useTransition } from "react";
import { estimateModels } from "@/app/actions";

type Row = { id: string; usd: number | null; error?: string };

export function ModelPrices({ models }: { models: { id: string; label: string; note: string }[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pending, start] = useTransition();
  const priceOf = (id: string) => rows?.find((r) => r.id === id);

  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setRows(await estimateModels()))}
        className="mb-3 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-60"
      >
        {pending ? "Fiyatlar alınıyor…" : "Güncel fiyatları Higgsfield'dan getir"}
      </button>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-gray-500">
            <tr>
              <th className="py-1 pr-3">Model</th>
              <th className="py-1 pr-3">Özellik</th>
              <th className="py-1">Tahmini / video</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => {
              const p = priceOf(m.id);
              return (
                <tr key={m.id} className="border-t border-gray-100">
                  <td className="py-1.5 pr-3 font-medium">{m.label}</td>
                  <td className="py-1.5 pr-3 text-gray-600">{m.note}</td>
                  <td className="py-1.5">
                    {!rows ? "—" : p?.usd != null ? `$${p.usd.toFixed(3)}` : <span className="text-xs text-red-600">{p?.error ?? "alınamadı"}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Fiyatlar hesabınıza özel olarak Higgsfield&apos;ın tahmin servisinden, mevcut süre/ses ayarınıza göre alınır.
      </p>
    </div>
  );
}
