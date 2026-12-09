"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";

type Props = {
  children: React.ReactNode;
  pendingText?: string;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger" | "success";
  className?: string;
  name?: string;
  value?: string;
  formAction?: (formData: FormData) => void | Promise<void>;
};

const styles: Record<NonNullable<Props["variant"]>, string> = {
  primary: "bg-indigo-600 hover:bg-indigo-700 text-white",
  secondary: "bg-white hover:bg-gray-50 text-gray-800 border border-gray-300",
  danger: "bg-red-600 hover:bg-red-700 text-white",
  success: "bg-emerald-600 hover:bg-emerald-700 text-white",
};

export function SubmitButton({ children, pendingText, confirm, variant = "primary", className = "", name, value, formAction }: Props) {
  const { pending } = useFormStatus();
  // Aynı formda birden fazla düğme varsa "yükleniyor" yalnızca basılan düğmede görünsün.
  const [clicked, setClicked] = useState(false);
  const [wasPending, setWasPending] = useState(false);
  if (pending !== wasPending) {
    setWasPending(pending);
    if (!pending) setClicked(false);
  }
  const mine = pending && (clicked || !formAction);
  return (
    <button
      type="submit"
      name={name}
      value={value}
      formAction={formAction}
      disabled={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) {
          e.preventDefault();
          return;
        }
        setClicked(true);
      }}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium shadow-sm transition disabled:cursor-wait disabled:opacity-60 ${styles[variant]} ${className}`}
    >
      {mine && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {mine ? (pendingText ?? "Lütfen bekleyin…") : children}
    </button>
  );
}
