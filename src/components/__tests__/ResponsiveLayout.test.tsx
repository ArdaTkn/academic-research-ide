import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "@/components/SettingsModal";
import { TopNavBar } from "@/components/TopNavBar";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import { APP_VERSION } from "@/version";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Responsive Viewport-Fit Layout (v0.6.1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      locale: "en",
      activeTab: "matrix",
      isSidebarCollapsed: false,
      isSettingsOpen: false,
      pdfViewer: null,
    });
  });

  it("renders compact TopNavBar without horizontal scroll and keeps Model Settings accessible", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "ok",
          version: "0.6.1",
          sqlite_ok: true,
          lancedb_ok: true,
          active_llm_provider: "ollama",
          active_llm_model: "qwen2.5:14b",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { container } = renderWithQuery(<TopNavBar />);

    const header = container.querySelector("header");
    expect(header).not.toBeNull();
    expect(header?.className).not.toContain("overflow-x-auto");
    expect(header?.className).toContain("overflow-hidden");
    expect(screen.getByText(`v${APP_VERSION}`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Model Settings" })).toBeInTheDocument();
  });

  it("constrains SettingsModal to 88vh with scrollable body so Save remains visible on short viewports", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          llm_provider: "ollama",
          llm_model: "qwen2.5:14b",
          llm_base_url: "http://127.0.0.1:11434/v1",
          embedding_provider: "openai_compatible",
          embedding_base_url: null,
          embedding_model: "BAAI/bge-small-en-v1.5",
          embedding_dim: 384,
          ui_locale: "en",
          watch_folder_path: null,
          watch_folder_enabled: false,
          has_api_key: false,
          llm_api_key_masked: "",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    useWorkspaceStore.setState({ isSettingsOpen: true });
    const { container } = renderWithQuery(<SettingsModal />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    const dialogCard = container.querySelector(".max-h-\\[88vh\\]");
    expect(dialogCard).not.toBeNull();
    const scrollBody = container.querySelector(".overflow-y-auto");
    expect(scrollBody).not.toBeNull();
  });

  it("auto-collapses sidebar when opening PDF panel on viewports narrower than 1440px", () => {
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    useWorkspaceStore.setState({ isSidebarCollapsed: false });

    useWorkspaceStore.getState().openPdfAtPage("p-1", 3, "sample quote", "Study");
    expect(useWorkspaceStore.getState().isSidebarCollapsed).toBe(true);
    expect(useWorkspaceStore.getState().pdfViewer?.pageNumber).toBe(3);
  });
});
