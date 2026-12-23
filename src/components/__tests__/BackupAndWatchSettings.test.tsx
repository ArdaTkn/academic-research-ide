import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "@/components/SettingsModal";
import { ToastContainer } from "@/components/ToastContainer";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Backup, Restore & Background Watch Settings (v0.8.0)", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isSettingsOpen: true,
      toasts: [],
    });
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:mock-backup-url"),
      });
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-backup-url");
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("displays watch status, downloads .zip backup, and restores with confirmation", async () => {
    let restorePosted = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/config")) {
        return new Response(
          JSON.stringify({
            llm_provider: "ollama",
            llm_model: "qwen2.5:7b-instruct",
            llm_base_url: "http://127.0.0.1:11434/v1",
            embedding_provider: "local_hash",
            embedding_base_url: null,
            embedding_model: "BAAI/bge-small-en-v1.5",
            embedding_dim: 384,
            ui_locale: "en",
            ai_mode: "ai",
            onboarding_completed: true,
            watch_folder_path: "/tmp/papers",
            watch_folder_enabled: true,
            watch_folder_interval_sec: 15,
            has_api_key: false,
            llm_api_key_masked: "",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/system/watch-status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            folder_path: "/tmp/papers",
            folder_exists: true,
            interval_sec: 15,
            running: true,
            last_scan_at: "2026-12-14T19:00:00Z",
            last_enqueued_count: 1,
            total_enqueued_count: 2,
            last_error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/system/backup/summary")) {
        return new Response(
          JSON.stringify({
            paper_count: 3,
            project_count: 1,
            draft_count: 1,
            pdf_file_count: 3,
            total_size_bytes: 2 * 1024 * 1024,
            data_dir: "/tmp/data",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/system/backup")) {
        return new Response(new Uint8Array([80, 75, 5, 6]), {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="academic-research-ide-backup-test.zip"',
          },
        });
      }
      if (url.endsWith("/system/restore") && init?.method === "POST") {
        restorePosted = true;
        return new Response(
          JSON.stringify({
            restored_papers: 3,
            restored_projects: 1,
            restored_drafts: 1,
            restored_pdfs: 3,
            backup_created_at: "2026-12-14T19:00:00Z",
            warnings: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const { container } = renderWithQuery(
      <>
        <SettingsModal />
        <ToastContainer />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Watch Folder" }));
    expect(await screen.findByText("Auto-watching every 15s")).toBeInTheDocument();

    const intervalInput = screen.getByLabelText("Scan Interval (sec)") as HTMLInputElement;
    await waitFor(() => expect(intervalInput.value).toBe("15"));

    fireEvent.click(screen.getByRole("button", { name: "Backup & Data" }));
    expect(
      await screen.findByText("3 papers · 1 projects · 1 drafts · 3 PDFs (2.0 MB)"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Download Backup (.zip)" }));
    expect(
      (await screen.findAllByText("Backup saved: academic-research-ide-backup-test.zip")).length,
    ).toBeGreaterThanOrEqual(1);

    const fileInput = container.querySelector('input[type="file"][accept=".zip,application/zip"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const mockFile = new File([new Uint8Array([80, 75])], "my-research-backup.zip", {
      type: "application/zip",
    });
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    expect(
      await screen.findByText(
        "Restoring 'my-research-backup.zip' replaces your current local database and PDFs (a safety copy is kept). Continue?",
      ),
    ).toBeInTheDocument();

    const confirmButtons = screen.getAllByRole("button", { name: "Restore from Backup..." });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(restorePosted).toBe(true));
    expect(
      (await screen.findAllByText("Restored 3 paper(s), 1 project(s), 1 draft(s).")).length,
    ).toBeGreaterThanOrEqual(1);

    fetchSpy.mockRestore();
  });
});
