import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftCriticTab } from "@/features/draft-critic/DraftCriticTab";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Draft } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const DRAFT_ITEM: Draft = {
  id: "d-10",
  title: "Deep Audit & Rewrite Test",
  content_markdown: "Transformational leadership always proves higher engagement [@lovelace2024].",
  style_profile_id: null,
  created_at: "2026-12-08T10:00:00Z",
  updated_at: "2026-12-08T10:00:00Z",
};

describe("Deep Critic mode & Style-Aligned Paragraph Rewrite", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      locale: "en",
      selectedDraftId: "d-10",
      activeParagraphIndex: 0,
      isAuditDrawerCollapsed: false,
      isZenMode: false,
      draftViewMode: "edit",
    });
  });

  it("switches to Deep audit mode, generates style rewrite, and applies it to the paragraph", async () => {
    let seenMode: string | undefined;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/drafts")) {
        return new Response(JSON.stringify([DRAFT_ITEM]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/drafts/d-10/audit") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { mode?: string };
        seenMode = body.mode;
        return new Response(
          JSON.stringify({
            id: "a-10",
            draft_id: "d-10",
            paragraph_index: 0,
            paragraph_hash: "h-10",
            paragraph_text: DRAFT_ITEM.content_markdown,
            overall_status: "warning",
            style_alignment_score: 0.8,
            evidence_coverage_score: 1.0,
            summary: "Audited in deep mode.",
            model_used: "deep:qwen2.5:14b",
            findings: [],
            created_at: "2026-12-08T10:01:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/drafts/d-10/rewrite") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            draft_id: "d-10",
            original_text: DRAFT_ITEM.content_markdown,
            rewritten_text:
              "Transformational leadership frequently indicates higher engagement [@lovelace2024].",
            rationale: "Softened absolutist claims to match cautious academic style.",
            changes_summary: ["'always' → 'frequently'", "'proves' → 'indicates'"],
            style_examples_used: ["Previous style excerpt"],
            mode_used: "llm",
            model_used: "qwen2.5:14b",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderWithQuery(<DraftCriticTab />);
    expect(await screen.findByDisplayValue("Deep Audit & Rewrite Test")).toBeInTheDocument();

    // 1. Deep moda geçip denetle
    fireEvent.click(screen.getByRole("button", { name: "Deep" }));
    fireEvent.click(screen.getByRole("button", { name: "Audit" }));
    await waitFor(() => expect(seenMode).toBe("deep"));
    expect(await screen.findByText("deep:qwen2.5:14b")).toBeInTheDocument();

    // 2. Stilimle Yeniden Yaz + Paragrafa Uygula
    fireEvent.click(screen.getByRole("button", { name: "Rewrite in My Style" }));
    expect(
      await screen.findByText(
        "Transformational leadership frequently indicates higher engagement [@lovelace2024].",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Apply to Paragraph" }));
    await waitFor(() => {
      const editor = screen.getByLabelText("Markdown draft editor") as HTMLTextAreaElement;
      expect(editor.value).toBe(
        "Transformational leadership frequently indicates higher engagement [@lovelace2024].",
      );
    });

    fetchSpy.mockRestore();
  });
});
