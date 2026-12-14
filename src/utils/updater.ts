import { isTauriDesktop } from "@/utils/nativeDialog";

export interface NativeUpdateProgress {
  phase: "downloading" | "installing";
  percent: number | null;
}

export interface NativeUpdateHandle {
  version: string;
  body: string | null;
  install: (onProgress?: (progress: NativeUpdateProgress) => void) => Promise<void>;
}

/**
 * Checks for signed GitHub Release updates via `tauri-plugin-updater` inside Tauri desktop.
 * Returns `null` when running in a standard browser or when already on the latest version.
 */
export async function checkNativeUpdate(): Promise<NativeUpdateHandle | null> {
  if (!isTauriDesktop()) return null;

  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;

  return {
    version: update.version,
    body: update.body ?? null,
    install: async (onProgress) => {
      let totalBytes = 0;
      let downloadedBytes = 0;

      onProgress?.({ phase: "downloading", percent: 0 });

      await update.download((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          onProgress?.({ phase: "downloading", percent: totalBytes > 0 ? 0 : null });
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          const pct =
            totalBytes > 0
              ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          onProgress?.({ phase: "downloading", percent: pct });
        } else if (event.event === "Finished") {
          onProgress?.({ phase: "installing", percent: 100 });
        }
      });

      onProgress?.({ phase: "installing", percent: 100 });

      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("shutdown_backend_for_update");
      } catch {
        // Proceed with installation even if sidecar already exited
      }

      await update.install();

      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}
