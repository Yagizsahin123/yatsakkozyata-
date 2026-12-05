import { STATUS_LABELS, type GenerationStatus } from "@/lib/data";

const colors: Record<GenerationStatus, string> = {
  preparing: "bg-sky-100 text-sky-800",
  video_generating: "bg-sky-100 text-sky-800",
  processing_video: "bg-sky-100 text-sky-800",
  pending_approval: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-gray-200 text-gray-700",
  failed: "bg-red-100 text-red-800",
  superseded: "bg-gray-100 text-gray-500",
};

export function StatusBadge({ status }: { status: GenerationStatus }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${colors[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}
