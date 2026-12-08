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
      theme: "dark",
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
});
