import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaperDetailDrawer } from "@/components/PaperDetailDrawer";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { PaperDetailResponse } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const SAMPLE_DETAIL: PaperDetailResponse = {
  paper: {
    id: "p-1",
    title: "Initial Autonomy Paper",
    authors: ["Ada Lovelace"],
    year: 2024,
    journal: null,
    doi: "10.1037/amp001",
    citation_key: "lovelace2024",
    abstract: null,
    language: "en",
    file_path: "/tmp/p1.pdf",
    file_hash_sha256: "hash-1",
    page_count: 10,
    sample_size: 250,
    sample_population: "Nurses",
    sampling_method: null,
    study_context: null,
    statistical_methods: ["SEM"],
    research_design: "Survey",
    ingestion_status: "completed",
    ingestion_error: null,
    created_at: "2026-11-24T10:00:00Z",
    updated_at: "2026-11-24T10:00:00Z",
  },
  variables: [
    {
      id: "pv-1",
      paper_id: "p-1",
      variable_id: "v-1",
      role: "independent",
      local_name: "Autonomy",
      page_number: 2,
    },
    {
      id: "pv-2",
      paper_id: "p-1",
      variable_id: "v-2",
      role: "dependent",
      local_name: "Engagement",
      page_number: 2,
    },
  ],
  relationships: [
    {
      id: "rel-1",
      paper_id: "p-1",
      source_variable_id: "v-1",
      target_variable_id: "v-2",
      source_role: "independent",
      target_role: "dependent",
      direction: "positive",
      effect_size: 0.41,
      effect_metric: "beta",
      p_value: "< .001",
      statistical_method: "SEM",
      mediator_variable_id: null,
      moderator_variable_id: null,
      sample_subgroup: null,
      page_number: 4,
      quote_snippet: "Autonomy positively predicted engagement.",
      grounding_status: "partial",
      grounding_score: 0.65,
      confidence_score: 0.9,
      created_at: "2026-11-24T10:00:00Z",
    },
  ],
  scales: [
    {
      id: "sc-1",
      paper_id: "p-1",
      variable_id: "v-1",
      name: "Work Autonomy Scale",
      original_authors: "Hackman",
      original_year: 1975,
      item_count: 7,
      cronbach_alpha: 0.82,
      composite_reliability: 0.86,
      ave: 0.58,
      response_format: "5-point Likert",
      language: "en",
      sample_size_override: null,
      adaptation_notes: null,
      page_number: 3,
      grounding_status: "unverified",
      grounding_score: 0.0,
      created_at: "2026-11-24T10:00:00Z",
    },
  ],
  claims: [],
};

describe("PaperDetailDrawer inline editing & DOI/OpenAlex enrich", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      selectedPaperId: "p-1",
      selectedScaleId: null,
    });
  });

  it("supports inline paper editing, scale save & verify, and DOI/OpenAlex enrichment", async () => {
    let currentDetail = structuredClone(SAMPLE_DETAIL);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/papers/p-1/enrich-metadata") && init?.method === "POST") {
        currentDetail = {
          ...currentDetail,
          paper: { ...currentDetail.paper, journal: "Journal of Applied Psychology" },
        };
        return new Response(
          JSON.stringify({
            paper: currentDetail.paper,
            source: "crossref",
            updated_fields: ["journal"],
            citation_count: 112,
            open_access_url: "https://oa.example.org/p1.pdf",
            message: "Updated 1 field(s) from CrossRef.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/papers/p-1") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { title?: string };
        currentDetail = {
          ...currentDetail,
          paper: { ...currentDetail.paper, title: body.title ?? currentDetail.paper.title },
        };
        return new Response(JSON.stringify(currentDetail.paper), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/scales/sc-1") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { cronbach_alpha?: number };
        currentDetail = {
          ...currentDetail,
          scales: [
            {
              ...currentDetail.scales[0],
              cronbach_alpha: body.cronbach_alpha ?? currentDetail.scales[0].cronbach_alpha,
              grounding_status: "verified",
              grounding_score: 1.0,
            },
          ],
        };
        return new Response(JSON.stringify(currentDetail.scales[0]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/papers/p-1")) {
        return new Response(JSON.stringify(currentDetail), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(<PaperDetailDrawer />);
    expect(await screen.findByText("Initial Autonomy Paper")).toBeInTheDocument();

    // 1. Satır içi makale düzenleme
    const editButtons = screen.getAllByRole("button", { name: "Edit" });
    fireEvent.click(editButtons[0]);
    const titleInput = screen.getByLabelText("Title");
    fireEvent.change(titleInput, { target: { value: "Edited Autonomy Monograph" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Edited Autonomy Monograph")).toBeInTheDocument();

    // 2. Satır içi ölçek düzenleme & doğrulama
    const scaleEditBtns = screen.getAllByTitle("Edit");
    fireEvent.click(scaleEditBtns[0]);
    const alphaInput = screen.getByLabelText("Cronbach α");
    fireEvent.change(alphaInput, { target: { value: "0.93" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & Verify" }));
    await waitFor(() => expect(screen.getByText("0.93")).toBeInTheDocument());

    // 3. DOI/OpenAlex zenginleştirme
    fireEvent.click(screen.getByRole("button", { name: "Enrich DOI/OpenAlex" }));
    expect(await screen.findByText("Updated 1 field(s) from CrossRef.")).toBeInTheDocument();
    expect(screen.getByText("112 citations")).toBeInTheDocument();
    expect(screen.getByText("Open Access Link")).toBeInTheDocument();

    fetchSpy.mockRestore();
  });
});
