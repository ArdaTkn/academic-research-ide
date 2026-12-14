import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "@/components/SettingsModal";
import { TopNavBar } from "@/components/TopNavBar";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("In-App Release Update Checker (v1.0.0)", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isSettingsOpen: false,
      activeTab: "matrix",
    });
  });

  it("displays update badge in TopNavBar and opens download URL when clicked", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/system/update-check")) {
        return new Response(
          JSON.stringify({
            current_version: "1.0.0",
            latest_version: "1.1.0",
            update_available: true,
            checked: true,
            release_url: "https://github.com/ArdaTkn/academic-research-ide/releases/tag/v1.1.0",
            download_url: "https://github.com/ArdaTkn/academic-research-ide/releases/download/v1.1.0/app.dmg",
            release_notes: "Fixes",
            published_at: "2026-12-20T10:00:00Z",
            error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            version: "1.0.0",
            sqlite_ok: true,
            lancedb_ok: true,
            active_llm_provider: "ollama",
            active_llm_model: "qwen2.5:7b-instruct",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(<TopNavBar />);

    const badge = await screen.findByRole("button", { name: "v1.1.0 Available" });
    fireEvent.click(badge);
    expect(openSpy).toHaveBeenCalledWith(
      "https://github.com/ArdaTkn/academic-research-ide/releases/download/v1.1.0/app.dmg",
      "_blank",
      "noopener,noreferrer",
    );

    fetchSpy.mockRestore();
    openSpy.mockRestore();
  });

  it("checks for updates in SettingsModal and reports latest version", async () => {
    useWorkspaceStore.setState({ isSettingsOpen: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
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
            watch_folder_path: null,
            watch_folder_enabled: false,
            watch_folder_interval_sec: 30,
            has_api_key: false,
            llm_api_key_masked: "",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/system/update-check")) {
        return new Response(
          JSON.stringify({
            current_version: "1.0.0",
            latest_version: "1.0.0",
            update_available: false,
            checked: true,
            release_url: "https://github.com/ArdaTkn/academic-research-ide/releases",
            download_url: null,
            release_notes: null,
            published_at: null,
            error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(<SettingsModal />);

    const checkBtn = await screen.findByRole("button", { name: "Check Updates" });
    fireEvent.click(checkBtn);

    await waitFor(() => {
      expect(screen.getByText("You are on the latest version (v1.0.0).")).toBeInTheDocument();
    });

    fetchSpy.mockRestore();
  });
});
