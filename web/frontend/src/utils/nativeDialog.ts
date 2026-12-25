import { safeHttpUrl } from "@/lib/safeUrl";

/**
 * Browser-safe external URL opener (desktop Tauri native dialogs are excluded from web).
 */
export function openExternalUrl(url: string): void {
  const safe = safeHttpUrl(url);
  if (!safe) {
    return;
  }
  if (typeof window !== "undefined") {
    window.open(safe, "_blank", "noopener,noreferrer");
  }
}
