import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadEvent } from "@tauri-apps/plugin-updater";

const checkMock = vi.fn();
const invokeMock = vi.fn();
const relaunchMock = vi.fn();

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: (...args: unknown[]) => checkMock(...args),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: (...args: unknown[]) => relaunchMock(...args),
}));

describe("Native Auto-Updater Helper (v1.2.0)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("returns null outside Tauri desktop environment", async () => {
    const { checkNativeUpdate } = await import("@/utils/updater");
    const result = await checkNativeUpdate();
    expect(result).toBeNull();
    expect(checkMock).not.toHaveBeenCalled();
  });

  it("downloads with progress, stops backend sidecar, installs, and relaunches in Tauri", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

    const installMock = vi.fn().mockResolvedValue(undefined);
    const downloadMock = vi.fn(async (cb?: (ev: DownloadEvent) => void) => {
      cb?.({ event: "Started", data: { contentLength: 200 } });
      cb?.({ event: "Progress", data: { chunkLength: 100 } });
      cb?.({ event: "Finished" });
    });

    checkMock.mockResolvedValue({
      version: "1.3.0",
      body: "New features",
      download: downloadMock,
      install: installMock,
    });
    invokeMock.mockResolvedValue(undefined);
    relaunchMock.mockResolvedValue(undefined);

    const { checkNativeUpdate } = await import("@/utils/updater");
    const handle = await checkNativeUpdate();
    expect(handle).not.toBeNull();
    expect(handle?.version).toBe("1.3.0");

    const seen: Array<{ phase: string; percent: number | null }> = [];
    await handle!.install((p) => seen.push(p));

    expect(seen).toEqual([
      { phase: "downloading", percent: 0 },
      { phase: "downloading", percent: 0 },
      { phase: "downloading", percent: 50 },
      { phase: "installing", percent: 100 },
      { phase: "installing", percent: 100 },
    ]);
    expect(invokeMock).toHaveBeenCalledWith("shutdown_backend_for_update");
    expect(installMock).toHaveBeenCalledTimes(1);
    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });
});
