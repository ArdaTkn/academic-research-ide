import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/CommandPalette";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("CommandPalette", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      activeTab: "matrix",
      isCommandPaletteOpen: true,
      selectedPaperId: null,
      selectedDraftId: null,
    });
  });

  it("filters actions/papers/drafts, navigates to a paper, and closes on Escape", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/papers")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: "p-42",
                  title: "Transformational Leadership Meta-Analysis",
                  authors: ["Ada Lovelace"],
                  year: 2024,
                  citation_key: "lovelace2024",
                  page_count: 12,
                  statistical_methods: ["SEM"],
                  ingestion_status: "completed",
                  created_at: "2026-11-24T10:00:00Z",
                  updated_at: "2026-11-24T10:00:00Z",
                  file_path: "/tmp/p42.pdf",
                  file_hash_sha256: "h42",
                },
              ],
              total: 1,
              limit: 100,
              offset: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/graph")) {
        return Promise.resolve(
          new Response(JSON.stringify({ nodes: [], edges: [], gaps: [], contradictions: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/drafts")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    });

    renderWithQuery(<CommandPalette />);

    const input = await screen.findByPlaceholderText(/Type a command/i);
    expect(await screen.findByText("Transformational Leadership Meta-Analysis")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Meta-Analysis" } });
    expect(screen.getByText("Transformational Leadership Meta-Analysis")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(useWorkspaceStore.getState().selectedPaperId).toBe("p-42");
      expect(useWorkspaceStore.getState().isCommandPaletteOpen).toBe(false);
    });

    useWorkspaceStore.getState().setCommandPaletteOpen(true);
    const reopenedInput = await screen.findByPlaceholderText(/Type a command/i);
    fireEvent.keyDown(reopenedInput, { key: "Escape" });
    expect(useWorkspaceStore.getState().isCommandPaletteOpen).toBe(false);

    fetchSpy.mockRestore();
  });
});
