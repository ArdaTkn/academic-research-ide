/**
 * Browser-safe external URL opener (desktop Tauri native dialogs are excluded from web).
 */
export function openExternalUrl(url: string): void {
  if (!url || !(url.startsWith("https://") || url.startsWith("http://"))) {
    return;
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
