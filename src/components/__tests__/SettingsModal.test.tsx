import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "@/components/SettingsModal";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("SettingsModal", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isSettingsOpen: true,
    });
  });

  it("updates provider preset URLs, tests connection, and lets user select detected models", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/config") && (!init?.method || init.method === "GET")) {
        return Promise.resolve(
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
              has_api_key: false,
              llm_api_key_masked: "",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.endsWith("/config/test") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              provider: "lm_studio",
              base_url: "http://127.0.0.1:1234/v1",
              latency_ms: 14,
              available_models: ["qwen2.5:14b", "llama3.1:8b"],
              model_found: true,
              message: "Connected (14 ms). Found 2 model(s).",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    });

    renderWithQuery(<SettingsModal />);

    const providerSelect = (await screen.findByLabelText("LLM Provider")) as HTMLSelectElement;
    const baseUrlInput = screen.getByLabelText("LLM Base URL (OpenAI-Compatible)") as HTMLInputElement;
    expect(baseUrlInput.value).toBe("http://127.0.0.1:11434/v1");

    fireEvent.change(providerSelect, { target: { value: "lm_studio" } });
    expect(baseUrlInput.value).toBe("http://127.0.0.1:1234/v1");

    fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
    expect(await screen.findByText("Connected (14 ms). Found 2 model(s).")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "llama3.1:8b" }));
    const modelInput = screen.getByLabelText("LLM Model Name") as HTMLInputElement;
    expect(modelInput.value).toBe("llama3.1:8b");

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    fetchSpy.mockRestore();
  });

  it("preserves custom OpenRouter DeepSeek model across preset click, save, and cancel-reopen", async () => {
    let savedConfig = {
      llm_provider: "openai_compatible",
      llm_model: "openai/gpt-4o-mini",
      llm_base_url: "https://openrouter.ai/api/v1",
      embedding_provider: "local_hash",
      embedding_base_url: null as string | null,
      embedding_model: "BAAI/bge-small-en-v1.5",
      embedding_dim: 384,
      ui_locale: "en",
      ai_mode: "ai",
      watch_folder_path: "",
      watch_folder_enabled: false,
      watch_folder_interval_sec: 30,
      has_api_key: true,
      llm_api_key_masked: "sk-or-***",
    };

    const manyModels = [
      ...Array.from({ length: 15 }, (_, idx) => `ai21/jamba-${idx}`),
      "deepseek/deepseek-chat-v3-0324",
      "google/gemini-2.5-pro",
    ];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/config") && (!init?.method || init.method === "GET")) {
        return Promise.resolve(
          new Response(JSON.stringify(savedConfig), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/config") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        savedConfig = {
          ...savedConfig,
          llm_provider: String(body.llm_provider ?? savedConfig.llm_provider),
          llm_base_url: String(body.llm_base_url ?? savedConfig.llm_base_url),
          llm_model: String(body.llm_model ?? savedConfig.llm_model),
        };
        return Promise.resolve(
          new Response(JSON.stringify(savedConfig), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/config/test") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              provider: "openai",
              base_url: "https://openrouter.ai/api/v1",
              latency_ms: 42,
              available_models: manyModels,
              model_found: true,
              message: "Connected (42 ms).",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    });

    renderWithQuery(<SettingsModal />);

    const modelInput = (await screen.findByLabelText("LLM Model Name")) as HTMLInputElement;
    const providerSelect = screen.getByLabelText("LLM Provider") as HTMLSelectElement;
    // openai_compatible normalizes cleanly to openai option
    expect(providerSelect.value).toBe("openai");

    // Typing DeepSeek then clicking OpenRouter must NOT overwrite the custom model
    fireEvent.change(modelInput, { target: { value: "deepseek/deepseek-chat-v3-0324" } });
    fireEvent.click(screen.getByRole("button", { name: "OpenRouter" }));
    expect(modelInput.value).toBe("deepseek/deepseek-chat-v3-0324");

    // Save persists model and keeps Saved notice visible
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Configuration saved.")).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();

    // Test Connection & filter huge OpenRouter model list for deepseek
    fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
    expect(await screen.findByText("Connected (42 ms).")).toBeInTheDocument();
    const filterInput = screen.getByPlaceholderText("Filter models (e.g. deepseek, llama, gemini)...");
    fireEvent.change(filterInput, { target: { value: "gemini" } });
    fireEvent.click(screen.getByRole("button", { name: "google/gemini-2.5-pro" }));
    expect(modelInput.value).toBe("google/gemini-2.5-pro");
    expect(screen.getByText(/Unsaved · Active: deepseek\/deepseek-chat-v3-0324/)).toBeInTheDocument();

    // Closing WITHOUT saving and reopening resets back to saved DeepSeek model
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => {
      expect(screen.queryByLabelText("LLM Model Name")).not.toBeInTheDocument();
    });
    useWorkspaceStore.setState({ isSettingsOpen: true });
    await waitFor(() => {
      expect((screen.getByLabelText("LLM Model Name") as HTMLInputElement).value).toBe(
        "deepseek/deepseek-chat-v3-0324",
      );
    });

    fetchSpy.mockRestore();
  });
});
