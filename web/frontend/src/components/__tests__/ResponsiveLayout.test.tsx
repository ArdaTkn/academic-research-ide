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
          db_ok: true,
          vector_ok: true,
          runtime_mode: "web",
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
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/usage")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              paper_count: 2,
              max_papers: 100,
              storage_used_bytes: 1024 * 1024,
              max_storage_bytes: 200 * 1024 * 1024,
              max_pdf_upload_bytes: 25 * 1024 * 1024,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            llm_provider: "gemini",
            llm_model: "gemini-2.5-flash",
            llm_base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
            embedding_provider: "local_hash",
            embedding_dim: 384,
            ui_locale: "en",
            ai_mode: "ai",
            onboarding_completed: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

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
