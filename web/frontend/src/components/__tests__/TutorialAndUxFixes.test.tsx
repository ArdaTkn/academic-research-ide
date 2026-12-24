import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { TopNavBar } from "@/components/TopNavBar";
import { hasSeenTutorial, markTutorialSeen } from "@/components/TutorialModal";
import { saveByokConfig } from "@/lib/byok";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function mockHealthyFetch(aiMode: "ai" | "library_only" = "ai", locale: "en" | "tr" = "en") {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.includes("/health")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            status: "ok",
            version: "1.2.1-web",
            db_ok: true,
            vector_ok: true,
            runtime_mode: "web",
            database_backend: "postgres",
            storage_backend: "vercel_blob",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/usage")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            paper_count: 1,
            max_papers: 100,
            storage_used_bytes: 1024 * 1024,
            max_storage_bytes: 150 * 1024 * 1024,
            max_pdf_upload_bytes: 20 * 1024 * 1024,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/config")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            llm_provider: "gemini",
            llm_model: "gemini-2.5-flash",
            llm_base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
            embedding_provider: "local_hash",
            embedding_dim: 384,
            ui_locale: locale,
            ai_mode: aiMode,
            onboarding_completed: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/analytics/overview")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            project_id: null,
            total_papers: 0,
            completed_papers: 0,
            total_variables: 0,
            total_relationships: 0,
            total_scales: 0,
            total_claims: 0,
            total_drafts: 0,
            grounding_verified_pct: 0,
            grounding_partial_pct: 0,
            grounding_unverified_pct: 0,
            contradiction_count: 0,
            gap_count: 0,
            papers_by_year: [],
            top_methods: [],
            top_variables: [],
            top_gaps: [],
            prisma_summary: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (
      url.includes("/projects") ||
      url.includes("/papers") ||
      url.includes("/drafts") ||
      url.includes("/citations/search") ||
      url.includes("/style-profiles")
    ) {
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
}

describe("AI Status Honesty, Non-Overlapping Focus Mode & Interactive Tutorial", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    useWorkspaceStore.setState({
      locale: "en",
      activeTab: "overview",
      isZenMode: false,
      isSettingsOpen: false,
      isOnboardingOpen: false,
      isTutorialOpen: false,
      isSidebarCollapsed: true,
      pdfViewer: null,
    });
  });

  it("shows amber 'AI Not Set' without a BYOK key and updates reactively when a key is saved", async () => {
    mockHealthyFetch("ai");
    renderWithQuery(<TopNavBar />);

    await waitFor(() => {
      expect(screen.getByText("AI Not Set")).toBeInTheDocument();
    });

    // Overflow menu shows separate AI status and workspace server row
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByText("Workspace server: Running")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect AI" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Interactive Tutorial" })).toBeInTheDocument();

    act(() => {
      saveByokConfig({ apiKey: "test-gemini-key" });
    });

    await waitFor(() => {
      expect(screen.getByText("AI Ready")).toBeInTheDocument();
    });
  });

  it("shows Turkish 'AI Bağlı Değil' when locale is tr and no key is configured", async () => {
    useWorkspaceStore.setState({ locale: "tr" });
    mockHealthyFetch("ai", "tr");
    renderWithQuery(<TopNavBar />);

    await waitFor(() => {
      expect(screen.getByText("AI Bağlı Değil")).toBeInTheDocument();
    });
  });

  it("renders non-overlapping focus mode bar (not fixed) and exits via button or Escape", async () => {
    markTutorialSeen("dev@local.test");
    mockHealthyFetch("ai");
    useWorkspaceStore.setState({ isZenMode: true, activeTab: "draft" });
    renderWithQuery(<App />);

    const bar = await screen.findByTestId("zen-mode-bar");
    expect(bar.className).not.toContain("fixed");
    expect(screen.queryByRole("button", { name: "Model Settings" })).not.toBeInTheDocument();

    // Ensure exit button works and verify Escape also exits
    fireEvent.click(screen.getByRole("button", { name: /Exit Zen Mode/i }));
    await waitFor(() => {
      expect(useWorkspaceStore.getState().isZenMode).toBe(false);
    });
    expect(await screen.findByRole("button", { name: "Model Settings" })).toBeInTheDocument();

    // Re-enter focus mode and verify Escape exits cleanly
    act(() => {
      useWorkspaceStore.getState().setZenMode(true);
    });
    expect(await screen.findByTestId("zen-mode-bar")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(useWorkspaceStore.getState().isZenMode).toBe(false);
    });
  });

  it("auto-opens tutorial once on first login, navigates all 6 steps, persists seen flag, and reopens from Settings", async () => {
    mockHealthyFetch("ai");
    const { unmount } = renderWithQuery(<App />);

    // Auto-opens on first mount (lazy chunk may take slightly longer under parallel load)
    expect(await screen.findByText("Step 1 of 6", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("Welcome to Your Research Desk")).toBeInTheDocument();

    // Advance through all 6 steps
    for (let step = 2; step <= 6; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(await screen.findByText(`Step ${step} of 6`)).toBeInTheDocument();
    }

    // Back button works
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Step 5 of 6")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Step 6 of 6")).toBeInTheDocument();

    // Finish marks tutorial seen
    fireEvent.click(screen.getByRole("button", { name: "Finish & Start Researching" }));
    await waitFor(() => {
      expect(hasSeenTutorial("dev@local.test")).toBe(true);
      expect(useWorkspaceStore.getState().isTutorialOpen).toBe(false);
    });

    unmount();

    // Second mount should NOT reopen tutorial automatically
    const secondMount = renderWithQuery(<App />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Model Settings" })).toBeInTheDocument();
    });
    expect(useWorkspaceStore.getState().isTutorialOpen).toBe(false);

    // Open Settings via TopNavBar inside the mounted App and click Replay Interactive Tutorial
    fireEvent.click(screen.getByRole("button", { name: "Model Settings" }));
    const replayBtn = await screen.findByRole("button", { name: "Replay Interactive Tutorial" });
    fireEvent.click(replayBtn);

    await waitFor(() => {
      expect(useWorkspaceStore.getState().isTutorialOpen).toBe(true);
      expect(useWorkspaceStore.getState().isSettingsOpen).toBe(false);
    });
    secondMount.unmount();
  }, 15000);
});
