import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaSummaryModal } from "@/components/PrismaSummaryModal";
import { IngestionSidebar } from "@/features/ingestion/IngestionSidebar";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Paper, Project } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const SAMPLE_PROJECT: Project = {
  id: "proj-1",
  name: "Leadership Meta-Analysis",
  description: "Scoped systematic review",
  color: "#935711",
  paper_count: 1,
  included_count: 0,
  excluded_count: 0,
  maybe_count: 0,
  unscreened_count: 1,
  created_at: "2026-12-08T10:00:00Z",
  updated_at: "2026-12-08T10:00:00Z",
};

const SAMPLE_PAPER: Paper = {
  id: "p-1",
  title: "Servant Leadership Meta Study",
  authors: ["Ada Lovelace"],
  year: 2024,
  journal: "Journal of Leadership",
  doi: "10.1000/sl2024",
  citation_key: "lovelace2024",
  abstract: null,
  language: "en",
  file_path: "/tmp/p1.pdf",
  file_hash_sha256: "hash-1",
  page_count: 14,
  sample_size: 400,
  sample_population: null,
  sampling_method: null,
  study_context: null,
  statistical_methods: ["Meta-analysis"],
  research_design: "Meta-analysis",
  ingestion_status: "completed",
  ingestion_error: null,
  screening_status: "unscreened",
  screening_note: null,
  created_at: "2026-12-08T10:00:00Z",
  updated_at: "2026-12-08T10:00:00Z",
};

describe("Project workspace scoping, PRISMA screening & DOI lookup", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isSidebarCollapsed: false,
      isZenMode: false,
      activeProjectId: null,
      screeningFilter: "all",
      isPrismaModalOpen: false,
      activeJobs: {},
    });
  });

  it("switches to a project, updates PRISMA screening, opens PRISMA summary & looks up a DOI", async () => {
    let screeningStatus: Paper["screening_status"] = "unscreened";
    let doiLookupCalls = 0;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/projects/proj-1/papers/p-1/screening") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { screening_status: Paper["screening_status"] };
        screeningStatus = body.screening_status;
        return new Response(
          JSON.stringify({
            project_id: "proj-1",
            paper_id: "p-1",
            screening_status: screeningStatus,
            screening_note: null,
            added_at: "2026-12-08T10:00:00Z",
            updated_at: "2026-12-08T10:01:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/projects/proj-1/prisma")) {
        return new Response(
          JSON.stringify({
            project_id: "proj-1",
            project_name: "Leadership Meta-Analysis",
            identified: 1,
            screened: screeningStatus === "unscreened" ? 0 : 1,
            unscreened: screeningStatus === "unscreened" ? 1 : 0,
            included: screeningStatus === "included" ? 1 : 0,
            excluded: screeningStatus === "excluded" ? 1 : 0,
            maybe: 0,
            exclusion_reasons: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/projects")) {
        return new Response(JSON.stringify([SAMPLE_PROJECT]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/references/lookup-doi") && init?.method === "POST") {
        doiLookupCalls += 1;
        return new Response(
          JSON.stringify({
            reference: {
              id: "ref-1",
              citation_key: "turing2023",
              entry_type: "article",
              title: "Computing Machinery Review",
              authors: ["Alan Turing"],
              year: 2023,
              journal: "Mind",
              doi: "10.1093/mind/2023",
              url: "https://doi.org/10.1093/mind/2023",
              source_format: "manual",
              raw_entry: null,
              matched_paper_id: null,
              created_at: "2026-12-08T10:00:00Z",
              updated_at: "2026-12-08T10:00:00Z",
            },
            source: "crossref",
            citation_count: 55,
            open_access_url: null,
            already_existed: false,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/papers")) {
        const paperItem: Paper = { ...SAMPLE_PAPER, screening_status: screeningStatus };
        return new Response(
          JSON.stringify({ items: [paperItem], total: 1, limit: 100, offset: 0 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(
      <>
        <IngestionSidebar />
        <PrismaSummaryModal />
      </>,
    );

    // 1. Projeyi seç
    await screen.findByText("Leadership Meta-Analysis (1)");
    const select = screen.getByLabelText("Workspace");
    fireEvent.change(select, { target: { value: "proj-1" } });
    await waitFor(() => expect(useWorkspaceStore.getState().activeProjectId).toBe("proj-1"));

    // 2. PRISMA Include düğmesine bas
    const includeBtn = await screen.findByRole("button", { name: "Include" });
    fireEvent.click(includeBtn);
    await waitFor(() => expect(screeningStatus).toBe("included"));

    // 3. PRISMA özet modalını aç
    fireEvent.click(screen.getByRole("button", { name: "PRISMA" }));
    expect(await screen.findByText("PRISMA 2020 Screening Flow")).toBeInTheDocument();
    expect(await screen.findByText("Studies Included")).toBeInTheDocument();

    // 4. Hızlı DOI sorgusu
    fireEvent.click(screen.getByRole("button", { name: "DOI" }));
    const doiInput = screen.getByPlaceholderText("Enter DOI (e.g. 10.1037/amp0000123)");
    fireEvent.change(doiInput, { target: { value: "10.1093/mind/2023" } });
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));
    await waitFor(() => expect(doiLookupCalls).toBe(1));
    expect(await screen.findByText(/Saved @turing2023 \(CrossRef\)/)).toBeInTheDocument();

    fetchSpy.mockRestore();
  });
});
