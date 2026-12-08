import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { PdfReaderPanel } from "@/components/PdfReaderPanel";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { PaperNote, PdfPageRenderResponse, PdfSearchResponse } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Faz 12: PdfReaderPanel In-PDF Search & Persistent Page Notes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      locale: "en",
      pdfViewer: {
        paperId: "p-1",
        pageNumber: 1,
        quote: null,
        paperTitle: "Leadership Monograph",
      },
    });
  });

  it("searches inside PDF to jump pages and creates/copies/deletes page notes", async () => {
    vi.spyOn(apiClient, "getPaperPageRender").mockImplementation((_pid, page, opts) => {
      const resp: PdfPageRenderResponse = {
        paper_id: "p-1",
        paper_title: "Leadership Monograph",
        page_number: page,
        page_count: 6,
        width: 612,
        height: 792,
        image_data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
        page_text: `Rendered text on page ${page}.`,
        quote_query: opts?.quote ?? null,
        match_found: Boolean(opts?.quote),
        highlights: opts?.quote ? [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }] : [],
      };
      return Promise.resolve(resp);
    });

    const notesStore: PaperNote[] = [
      {
        id: "n-1",
        paper_id: "p-1",
        page_number: 1,
        quote_text: "Safety climate shapes outcomes.",
        note_text: "Initial baseline definition.",
        color: "amber",
        created_at: "2026-12-08T00:00:00Z",
        updated_at: "2026-12-08T00:00:00Z",
      },
    ];

    vi.spyOn(apiClient, "getPaperNotes").mockImplementation(() => Promise.resolve([...notesStore]));
    vi.spyOn(apiClient, "createPaperNote").mockImplementation((pid, body) => {
      const created: PaperNote = {
        id: "n-2",
        paper_id: pid,
        page_number: body.page_number,
        quote_text: body.quote_text ?? null,
        note_text: body.note_text,
        color: body.color ?? "amber",
        created_at: "2026-12-08T00:05:00Z",
        updated_at: "2026-12-08T00:05:00Z",
      };
      notesStore.push(created);
      return Promise.resolve(created);
    });
    const deleteSpy = vi
      .spyOn(apiClient, "deletePaperNote")
      .mockImplementation((noteId) => {
        const idx = notesStore.findIndex((n) => n.id === noteId);
        if (idx !== -1) notesStore.splice(idx, 1);
        return Promise.resolve({ deleted: true, note_id: noteId });
      });

    const searchResp: PdfSearchResponse = {
      paper_id: "p-1",
      query: "mediator",
      total_matches: 2,
      matches: [
        {
          page_number: 4,
          snippet: "…psychological safety acts as a key mediator…",
          match_count: 2,
          highlights: [{ x: 0.2, y: 0.4, w: 0.25, h: 0.03 }],
        },
      ],
    };
    const searchSpy = vi.spyOn(apiClient, "searchPaperPdf").mockResolvedValue(searchResp);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderWithQuery(<PdfReaderPanel />);

    await waitFor(() => {
      expect(screen.getByText("Initial baseline definition.")).toBeInTheDocument();
    });

    // Atifla kopyala
    fireEvent.click(screen.getByTitle("Copy with citation"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0][0]).toContain("Initial baseline definition.");
    expect(writeText.mock.calls[0][0]).toContain("Leadership Monograph");

    // PDF ici arama yap -> eslesmeye tikla -> 4. sayfaya zipla
    fireEvent.change(screen.getByPlaceholderText("Search inside PDF..."), {
      target: { value: "mediator" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith("p-1", "mediator");
      expect(screen.getByText("2 hit(s) on 1 page(s)")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/…psychological safety acts as a key mediator…/));
    await waitFor(() => {
      expect(useWorkspaceStore.getState().pdfViewer?.pageNumber).toBe(4);
    });

    // 4. sayfada yeni not ekle
    const noteInput = await waitFor(() =>
      screen.getByPlaceholderText("Write an empirical note or critique for p. 4..."),
    );
    fireEvent.change(noteInput, {
      target: { value: "Mediator sample N=312." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Note" }));

    await waitFor(() => {
      expect(screen.getByText("Mediator sample N=312.")).toBeInTheDocument();
    });

    // Silme dugmesi cagrilsin
    const deleteBtns = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteBtns[0]);
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("n-2");
    });
  });
});
