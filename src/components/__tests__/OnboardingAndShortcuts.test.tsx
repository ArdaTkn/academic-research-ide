import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { OnboardingWizardModal } from "@/components/OnboardingWizardModal";
import { ShortcutsModal } from "@/components/ShortcutsModal";
import { ToastContainer } from "@/components/ToastContainer";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function ThrowingChild(): React.ReactElement {
  throw new Error("Simulated render explosion");
}

describe("OnboardingWizardModal, ShortcutsModal & AppErrorBoundary", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isOnboardingOpen: false,
      isShortcutsModalOpen: false,
      toasts: [],
      activeProjectId: null,
      selectedDraftId: null,
    });
  });

  it("supports cloud preset auto-fill, seeding demo workspace, and saving library-only mode", async () => {
    const patchBodies: Array<Record<string, unknown>> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/config") && (!init?.method || init.method === "GET")) {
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
            onboarding_completed: false,
            has_api_key: false,
            llm_api_key_masked: "",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/system/ollama-status")) {
        return new Response(
          JSON.stringify({
            running: false,
            base_url: "http://127.0.0.1:11434",
            models: [],
            recommended_models: ["qwen2.5:7b-instruct", "llama3.1:8b"],
            error: "connection refused",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/config") && init?.method === "PATCH") {
        if (init.body) {
          patchBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        }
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
            ai_mode: "library_only",
            onboarding_completed: true,
            has_api_key: false,
            llm_api_key_masked: "",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/system/seed-demo") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            project_id: "demo-proj-1",
            project_name: "Demo: Remote Leadership & Burnout",
            papers_created: 3,
            draft_id: "demo-draft-1",
            already_existed: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    useWorkspaceStore.setState({ isOnboardingOpen: true });
    renderWithQuery(
      <>
        <OnboardingWizardModal />
        <ToastContainer />
      </>,
    );

    expect(await screen.findByText("Welcome to Academic Research IDE")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cloud AI \(API Key\)/i }));
    fireEvent.click(screen.getByRole("button", { name: "Gemini" }));
    expect(
      (screen.getByLabelText("LLM Base URL (OpenAI-Compatible)") as HTMLInputElement).value,
    ).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect((screen.getByLabelText("LLM Model Name") as HTMLInputElement).value).toBe(
      "gemini-2.5-flash",
    );

    fireEvent.click(screen.getByRole("button", { name: /Fast Library Mode \(No AI\)/i }));
    fireEvent.click(screen.getByRole("button", { name: "Start Researching" }));

    await waitFor(() => {
      expect(
        patchBodies.some(
          (b) =>
            b.ai_mode === "library_only" &&
            b.embedding_provider === "local_hash" &&
            b.onboarding_completed === true,
        ),
      ).toBe(true);
    });
    expect(useWorkspaceStore.getState().isOnboardingOpen).toBe(false);

    // Re-open to test Seed Demo button
    useWorkspaceStore.setState({ isOnboardingOpen: true });
    fireEvent.click(await screen.findByRole("button", { name: /Load 3-Paper Demo Workspace/i }));
    await waitFor(() => {
      expect(useWorkspaceStore.getState().activeProjectId).toBe("demo-proj-1");
    });
    expect(screen.getByText(/Demo workspace ready: Demo: Remote Leadership & Burnout/)).toBeInTheDocument();

    fetchSpy.mockRestore();
  });

  it("opens and closes ShortcutsModal", () => {
    useWorkspaceStore.setState({ isShortcutsModalOpen: true });
    render(<ShortcutsModal />);
    expect(screen.getByText("Keyboard Shortcuts & Quick Tips")).toBeInTheDocument();
    expect(screen.getByText("Open Command Palette (search papers, concepts, actions)")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useWorkspaceStore.getState().isShortcutsModalOpen).toBe(false);
  });

  it("renders warm recovery UI inside AppErrorBoundary when child throws", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <AppErrorBoundary>
        <ThrowingChild />
      </AppErrorBoundary>,
    );
    expect(screen.getByText("Something unexpected happened in the interface")).toBeInTheDocument();
    expect(screen.getByText("Simulated render explosion")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload Workspace" })).toBeInTheDocument();
    consoleSpy.mockRestore();
  });
});
