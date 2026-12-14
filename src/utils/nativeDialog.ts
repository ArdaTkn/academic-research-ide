/**
 * Zero-dependency Tauri OS native file & folder dialog helpers.
 * Falls back cleanly to `null` when running in a standard browser environment.
 */
export function isTauriDesktop(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>)
  );
}

export async function pickNativeFolder(title?: string): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<string | null>("pick_folder", { title: title ?? null });
    return result && result.trim() ? result.trim() : null;
  } catch {
    return null;
  }
}

export async function pickNativePdfPaths(title?: string): Promise<string[] | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<string[]>("pick_pdf_files", { title: title ?? null });
    return Array.isArray(result) ? result.filter((p) => typeof p === "string" && p.trim().length > 0) : [];
  } catch {
    return null;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url || !(url.startsWith("https://") || url.startsWith("http://"))) {
    return;
  }
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_external_url", { url });
      return;
    } catch {
      // Fallback to window.open if invoke fails
    }
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
