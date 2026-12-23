import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthGate } from "@/components/AuthGate";
import { OnboardingWizardModal } from "@/components/OnboardingWizardModal";
import { SettingsModal } from "@/components/SettingsModal";
import {
  BYOK_STORAGE_KEY,
  clearByokApiKey,
  getByokHeaders,
  loadByokConfig,
  saveByokConfig,
} from "@/lib/byok";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Web Edition AuthGate, Zero-Storage BYOK & Quota Settings", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    useWorkspaceStore.setState({
      locale: "en",
      isSettingsOpen: false,
      isOnboardingOpen: false,
    });
  });

  it("persists BYOK settings only in browser localStorage and builds ephemeral HTTP headers", () => {
    saveByokConfig({
      aiMode: "ai",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      apiKey: "gsk_test_secret_123",
    });

    const loaded = loadByokConfig();
    expect(loaded.provider).toBe("groq");
    expect(loaded.model).toBe("llama-3.3-70b-versatile");
    expect(loaded.apiKey).toBe("gsk_test_secret_123");
    expect(window.localStorage.getItem(BYOK_STORAGE_KEY)).toContain("gsk_test_secret_123");

    const headers = getByokHeaders();
    expect(headers["X-LLM-Provider"]).toBe("groq");
    expect(headers["X-LLM-Model"]).toBe("llama-3.3-70b-versatile");
    expect(headers["X-LLM-Api-Key"]).toBe("gsk_test_secret_123");

    clearByokApiKey();
    expect(loadByokConfig().apiKey).toBe("");
    expect(getByokHeaders()["X-LLM-Api-Key"]).toBeUndefined();
  });

  it("bypasses login form cleanly when running in dev auth mode", () => {
    render(
      <AuthGate>
        <div>Workspace Content</div>
      </AuthGate>,
    );
    expect(screen.getByText("Workspace Content")).toBeInTheDocument();
  });

  it("renders web-only SettingsModal without desktop sections and shows quota bars", async () => {
    saveByokConfig({
      provider: "gemini",
      model: "gemini-2.5-flash",
      apiKey: "AIzaTestKey123",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/usage")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              paper_count: 12,
              max_papers: 100,
              storage_used_bytes: 15 * 1024 * 1024,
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
    renderWithQuery(<SettingsModal />);

    await waitFor(() => {
      expect(screen.getByText("Browser-Only Storage")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Ollama/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Watch Folder/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear Key" }));
    expect(loadByokConfig().apiKey).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Account & Quota" }));
    await waitFor(() => {
      expect(screen.getByText("12 / 100")).toBeInTheDocument();
      expect(screen.getByText("15.0 MB / 200 MB")).toBeInTheDocument();
    });
  });

  it("renders OnboardingWizardModal with Cloud BYOK and Library-Only options (no Ollama)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          llm_provider: "gemini",
          llm_model: "gemini-2.5-flash",
          llm_base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
          embedding_provider: "local_hash",
          embedding_dim: 384,
          ui_locale: "en",
          ai_mode: "ai",
          onboarding_completed: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    useWorkspaceStore.setState({ isOnboardingOpen: true });
    renderWithQuery(<OnboardingWizardModal />);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Ollama/i)).not.toBeInTheDocument();
  });
});
