import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetApiBaseUrlCache } from "@/api/client";
import { StartupReadinessGate } from "@/components/StartupReadinessGate";
import { ToastContainer } from "@/components/ToastContainer";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import { APP_VERSION } from "@/version";

describe("Undo Toast Actions & Startup Diagnostics Report (v0.9.0)", () => {
  beforeEach(() => {
    resetApiBaseUrlCache();
    useWorkspaceStore.setState({
      locale: "en",
      toasts: [],
    });
  });

  it("renders Undo action inside ToastContainer, triggers callback, and dismisses toast", () => {
    const undoSpy = vi.fn();
    useWorkspaceStore.getState().pushToast("info", "Draft 'Discussion' deleted.", {
      label: "Undo",
      onClick: undoSpy,
    });

    render(<ToastContainer />);

    expect(screen.getByText("Draft 'Discussion' deleted.")).toBeInTheDocument();
    const undoBtn = screen.getByRole("button", { name: "Undo" });
    fireEvent.click(undoBtn);

    expect(undoSpy).toHaveBeenCalledTimes(1);
    expect(useWorkspaceStore.getState().toasts).toHaveLength(0);
  });

  it("shows progress bar during startup probe and copies diagnostic report on failure", async () => {
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Connection refused"));

    render(
      <StartupReadinessGate pollIntervalMs={15} timeoutMs={45}>
        <div>Ready</div>
      </StartupReadinessGate>,
    );

    expect(screen.getByRole("progressbar")).toBeInTheDocument();

    const copyBtn = await screen.findByRole("button", { name: "Copy Diagnostic Report" });
    fireEvent.click(copyBtn);

    await waitFor(() => expect(writeTextSpy).toHaveBeenCalledTimes(1));
    const copiedPayload = writeTextSpy.mock.calls[0]?.[0] as string;
    expect(copiedPayload).toContain(`Academic Research IDE v${APP_VERSION}`);
    expect(copiedPayload).toContain("Error:");
    expect(await screen.findByText("Report Copied")).toBeInTheDocument();

    fetchSpy.mockRestore();
  });
});
