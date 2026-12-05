"use client";

import { useFormStatus } from "react-dom";

type Props = {
  children: React.ReactNode;
  pendingText?: string;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger" | "success";
  className?: string;
  name?: string;
  value?: string;
};

const styles: Record<NonNullable<Props["variant"]>, string> = {
  primary: "bg-indigo-600 hover:bg-indigo-700 text-white",
  secondary: "bg-white hover:bg-gray-50 text-gray-800 border border-gray-300",
  danger: "bg-red-600 hover:bg-red-700 text-white",
  success: "bg-emerald-600 hover:bg-emerald-700 text-white",
};

export function SubmitButton({ children, pendingText, confirm, variant = "primary", className = "", name, value }: Props) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium shadow-sm transition disabled:cursor-wait disabled:opacity-60 ${styles[variant]} ${className}`}
    >
      {pending && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {pending ? (pendingText ?? "Lütfen bekleyin…") : children}
    </button>
  );
}
