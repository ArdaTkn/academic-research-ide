import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IngestionSidebar } from "@/features/ingestion/IngestionSidebar";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Paper } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const SAMPLE_PAPER: Paper = {
  id: "p-1",
  title: "Workplace Autonomy Study",
  authors: ["Ada Lovelace"],
  year: 2024,
  journal: "Journal of Work",
  doi: "10.1000/1",
  citation_key: "lovelace2024",
  abstract: null,
  language: "en",
  file_path: "/tmp/p1.pdf",
  file_hash_sha256: "hash-1",
  page_count: 10,
  sample_size: 250,
  sample_population: null,
  sampling_method: null,
  study_context: null,
  statistical_methods: ["SEM"],
  research_design: "Survey",
  ingestion_status: "completed",
  ingestion_error: null,
  created_at: "2026-11-24T10:00:00Z",
  updated_at: "2026-11-24T10:00:00Z",
};

describe("IngestionSidebar delete confirmation", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isSidebarCollapsed: false,
      selectedPaperId: null,
      activeJobs: {},
    });
  });

  it("requires explicit two-step confirmation before deleting a paper", async () => {
    let deleteCount = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes("/papers/p-1") && init?.method === "DELETE") {
        deleteCount += 1;
        return Promise.resolve(
          new Response(JSON.stringify({ deleted: true, paper_id: "p-1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/papers")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [SAMPLE_PAPER], total: 1, limit: 100, offset: 0 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    });

    renderWithQuery(<IngestionSidebar />);
    expect(await screen.findByText("Workplace Autonomy Study")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(deleteCount).toBe(0);
    expect(screen.getByText("Delete this paper?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Delete this paper?")).not.toBeInTheDocument();
    expect(deleteCount).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(deleteCount).toBe(1));

    fetchSpy.mockRestore();
  });
});
