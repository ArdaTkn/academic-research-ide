import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AutopilotTab } from "@/features/autopilot/AutopilotTab";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("AutopilotTab 5-step workflow", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({ locale: "en", activeTab: "autopilot", activeProjectId: null });
  });

  it("walks through Harvest, Synthesis, Grounded IMRaD Draft, Journals/Reviewer #2, and Publish handoff", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/projects")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      if (url.includes("/autopilot/harvest")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              topic: "remote work autonomy",
              total_found: 2,
              deduplicated_count: 1,
              candidates: [
                {
                  candidate_id: "cand-1",
                  title: "Autonomy in Remote Work",
                  authors: ["Ada Lovelace"],
                  year: 2024,
                  venue: "J. Applied Psych",
                  doi: "10.1000/rw-1",
                  abstract: "Remote work autonomy reduces burnout.",
                  citation_count: 42,
                  source: "openalex",
                  url: "https://openalex.org/W1",
                  oa_pdf_url: "https://arxiv.org/pdf/2401.12345.pdf",
                  is_open_access: true,
                  relevance_score: 88,
                  prisma_decision: "included",
                  prisma_rationale: "High topic overlap.",
                  citation_key: "lovelace2024autonomy",
                },
              ],
              warnings: [],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/autopilot/synthesize")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              project_id: null,
              paper_count: 1,
              reference_count: 1,
              claim_count: 2,
              scale_count: 1,
              gap_count: 1,
              contradiction_count: 0,
              executive_summary: "Grounded corpus synthesis summary.",
              top_gaps: [],
              top_contradictions: [],
              hypotheses: [
                {
                  id: "H1",
                  statement: "Autonomy lowers burnout.",
                  rationale: "Gap analysis.",
                  independent_variable: "Autonomy",
                  dependent_variable: "Burnout",
                  recommended_method: "SEM",
                },
              ],
              recommended_scales: [],
              mode_used: "deterministic",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/autopilot/generate-draft")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              draft_id: "draft-123",
              title: "Autonomy Paper",
              content_markdown: "# Autonomy Paper\n\n## Abstract\n[@lovelace2024autonomy]",
              word_count: 8,
              verified_citations: ["lovelace2024autonomy"],
              stripped_hallucinated_citations: [],
              mode_used: "deterministic",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/autopilot/match-journals")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: "remote work autonomy",
              journals: [
                {
                  source_id: "S1",
                  name: "Diamond Psych Journal",
                  issn: "1111-2222",
                  publisher: "Open Press",
                  is_open_access: true,
                  is_diamond_oa: true,
                  apc_usd: 0,
                  two_yr_mean_citedness: 3.1,
                  works_count: 200,
                  homepage_url: "https://example.org",
                  match_score: 95,
                  rationale: "Diamond OA match.",
                },
              ],
              warnings: [],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/autopilot/pre-review")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              readiness_score: 80,
              word_count: 8,
              sections_present: ["Abstract"],
              sections_missing: ["Methods"],
              valid_citations: ["lovelace2024autonomy"],
              unknown_citations: [],
              strengths: ["Grounded citation."],
              major_issues: [],
              minor_issues: [],
              ethics_checklist: ["Disclose AI assistance."],
              cover_letter: "Dear Editor of Diamond Psych Journal...",
              highlights: ["Key finding."],
              mode_used: "deterministic",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    renderWithQuery(<AutopilotTab />);

    // Step 1: Harvest
    fireEvent.change(screen.getByPlaceholderText("e.g., Remote work autonomy and employee burnout"), {
      target: { value: "remote work autonomy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search Academic Databases" }));
    await waitFor(() => {
      expect(screen.getByText("Autonomy in Remote Work")).toBeInTheDocument();
    });

    // Step 2: Synthesize
    fireEvent.click(screen.getByRole("button", { name: "2. Synthesize" }));
    fireEvent.click(screen.getByRole("button", { name: "Run Synthesis & Hypotheses" }));
    await waitFor(() => {
      expect(screen.getByText("Grounded corpus synthesis summary.")).toBeInTheDocument();
    });

    // Step 3: Draft
    fireEvent.click(screen.getByRole("button", { name: "3. IMRaD Draft" }));
    fireEvent.click(screen.getByRole("button", { name: "Generate Grounded IMRaD Draft" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open in Drafts Editor" })).toBeInTheDocument();
    });

    // Step 4: Journals & Audit
    fireEvent.click(screen.getByRole("button", { name: "4. Journals & Audit" }));
    fireEvent.click(screen.getByRole("button", { name: "Find Matching Journals" }));
    await waitFor(() => {
      expect(screen.getByText("Diamond Psych Journal")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Reviewer #2 Audit & Cover Letter" }));
    await waitFor(() => {
      expect(screen.getByText("80")).toBeInTheDocument();
    });

    // Step 5: Publish handoff
    fireEvent.click(screen.getByRole("button", { name: "5. Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Publishing Hub" }));
    expect(useWorkspaceStore.getState().activeTab).toBe("publishing");
  });
});
