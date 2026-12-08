import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiteratureChatDrawer } from "@/components/LiteratureChatDrawer";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("LiteratureChatDrawer grounded Q&A", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      isChatDrawerOpen: true,
      activeProjectId: null,
      pdfViewer: null,
    });
  });

  it("submits a question, renders answer with verified sources, and opens PDF at page", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/qa/ask") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            question: "How does autonomy influence engagement?",
            answer_markdown: "Job autonomy strongly predicts work engagement [1].",
            citations: [
              {
                citation_index: 1,
                paper_id: "p-1",
                paper_title: "Autonomy Meta-Analysis",
                authors: ["Ada Lovelace"],
                year: 2024,
                citation_key: "lovelace2024",
                page_number: 6,
                quote_snippet: "Autonomy exhibited a significant positive relationship with engagement.",
                source_type: "claim",
                grounding_status: "verified",
                relevance_score: 0.94,
              },
            ],
            mode_used: "llm",
            model_used: "qwen2.5:14b",
            project_id: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(<LiteratureChatDrawer />);
    const input = screen.getByPlaceholderText(
      "Ask a research question across your ingested papers...",
    );
    fireEvent.change(input, { target: { value: "How does autonomy influence engagement?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(
      await screen.findByText("Job autonomy strongly predicts work engagement [1]."),
    ).toBeInTheDocument();
    expect(screen.getByText("Verified Sources (1)")).toBeInTheDocument();
    expect(screen.getByText("Autonomy Meta-Analysis")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Open page 6 in PDF reader"));
    expect(useWorkspaceStore.getState().pdfViewer).toEqual({
      paperId: "p-1",
      pageNumber: 6,
      quote: "Autonomy exhibited a significant positive relationship with engagement.",
      paperTitle: "Autonomy Meta-Analysis",
    });

    fetchSpy.mockRestore();
  });
});
