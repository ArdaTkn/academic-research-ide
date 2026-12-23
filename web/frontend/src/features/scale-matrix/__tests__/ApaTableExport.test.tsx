import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildApaScaleTableHtml,
  buildApaScaleTableLatex,
  buildApaScaleTableMarkdown,
} from "@/features/scale-matrix/apaTable";
import { ScaleMatrixTab } from "@/features/scale-matrix/ScaleMatrixTab";
import { DEFAULT_MATRIX_FILTERS, useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { ScaleMatrixResponse, ScaleMatrixRow } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const SAMPLE_ROW: ScaleMatrixRow = {
  scale_id: "sc-1",
  paper_id: "p-1",
  paper_title: "Remote Work Study",
  authors: ["Ada Lovelace"],
  year: 2024,
  variable_id: "v-1",
  variable_label: "Work Engagement",
  scale_name: "UWES-9 Scale",
  original_authors: "Schaufeli et al.",
  original_year: 2006,
  item_count: 9,
  cronbach_alpha: 0.91,
  composite_reliability: 0.93,
  ave: 0.65,
  response_format: "7-point Likert",
  sample_size: 310,
  sample_population: "Engineers",
  statistical_methods: ["SEM"],
  research_design: "Survey",
  page_number: 4,
  quote_snippet: null,
  grounding_status: "verified",
  grounding_score: 0.95,
  grounding_note: null,
};

describe("Faz 12: APA 7 Scale Table Export", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      locale: "en",
      activeProjectId: null,
      matrixFilters: { ...DEFAULT_MATRIX_FILTERS },
    });
  });

  it("formats APA 7 HTML, Markdown, and LaTeX scale tables cleanly", () => {
    const opts = { title: "Measurement Summary", note: "Note. N = 310." };
    const html = buildApaScaleTableHtml([SAMPLE_ROW], opts);
    expect(html).toContain("Table 1");
    expect(html).toContain("UWES-9 Scale");
    expect(html).toContain("0.91");
    expect(html).toContain("border-top:1.5px solid #000");

    const md = buildApaScaleTableMarkdown([SAMPLE_ROW], opts);
    expect(md).toContain("| UWES-9 Scale | Work Engagement | 0.91 | 0.93 | 0.65 | 9 | 310 | Ada Lovelace (2024) |");

    const tex = buildApaScaleTableLatex([SAMPLE_ROW], opts);
    expect(tex).toContain("\\begin{table}");
    expect(tex).toContain("UWES-9 Scale & Work Engagement & 0.91");
  });

  it("copies APA Markdown table from ScaleMatrixTab toolbar button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const sampleMatrix: ScaleMatrixResponse = {
      items: [SAMPLE_ROW],
      total: 1,
      limit: 25,
      offset: 0,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/matrix/scales")) {
        return Promise.resolve(
          new Response(JSON.stringify(sampleMatrix), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/matrix/methods")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ nodes: [], edges: [], gaps: [], contradictions: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    renderWithQuery(<ScaleMatrixTab />);

    await waitFor(() => {
      expect(screen.getByText("UWES-9 Scale")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "APA (MD)" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0][0]).toContain("UWES-9 Scale");
    expect(screen.getByText("APA 7 table copied (MD)")).toBeInTheDocument();
  });
});
