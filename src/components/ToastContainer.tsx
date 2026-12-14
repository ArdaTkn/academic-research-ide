import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function ToastContainer() {
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[70] flex max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => {
        const toneClasses =
          toast.tone === "success"
            ? "border-emerald-300 bg-emerald-50 text-emerald-900"
            : toast.tone === "error"
              ? "border-rose-300 bg-rose-50 text-rose-900"
              : "border-[#d8cbb2] bg-[#faf6ee] text-[#2b241b]";

        const Icon =
          toast.tone === "success"
            ? CheckCircle2
            : toast.tone === "error"
              ? AlertCircle
              : Info;

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-lg ${toneClasses}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1 leading-snug">{toast.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
