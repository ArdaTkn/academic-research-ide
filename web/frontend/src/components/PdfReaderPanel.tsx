import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FileWarning,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ApiClientError, apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { NoteColor, PaperNote, PdfSearchResponse } from "@/types/contracts";

const NOTE_CARD_STYLE: Record<NoteColor, string> = {
  amber: "border-amber-300 bg-amber-50/80 text-amber-950",
  sage: "border-emerald-300 bg-emerald-50/80 text-emerald-950",
  sky: "border-sky-300 bg-sky-50/80 text-sky-950",
  rose: "border-rose-300 bg-rose-50/80 text-rose-950",
};

const NOTE_DOT_STYLE: Record<NoteColor, string> = {
  amber: "bg-amber-500",
  sage: "bg-emerald-600",
  sky: "bg-sky-600",
  rose: "bg-rose-600",
};

export function PdfReaderPanel() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const pdfViewer = useWorkspaceStore((s) => s.pdfViewer);
  const pdfPanelWidth = useWorkspaceStore((s) => s.pdfPanelWidth);
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);
  const setPdfViewerPage = useWorkspaceStore((s) => s.setPdfViewerPage);
  const closePdfViewer = useWorkspaceStore((s) => s.closePdfViewer);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [zoom, setZoom] = useState(2.0);
  const [showExtractedText, setShowExtractedText] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchResults, setSearchResults] = useState<PdfSearchResponse | null>(null);
  const [notesScope, setNotesScope] = useState<"page" | "all">("page");
  const [noteText, setNoteText] = useState("");
  const [quoteText, setQuoteText] = useState("");
  const [noteColor, setNoteColor] = useState<NoteColor>("amber");
  const [copiedNoteId, setCopiedNoteId] = useState<string | null>(null);

  useEffect(() => {
    setSearchResults(null);
    setSearchInput("");
  }, [pdfViewer?.paperId]);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: [
      "paper-page-render",
      pdfViewer?.paperId ?? null,
      pdfViewer?.pageNumber ?? 1,
      pdfViewer?.quote ?? null,
      zoom,
    ],
    queryFn: () =>
      apiClient.getPaperPageRender(pdfViewer!.paperId, pdfViewer!.pageNumber, {
        quote: pdfViewer!.quote ?? undefined,
        zoom,
      }),
      enabled: Boolean(pdfViewer),
      retry: false,
    });

  const notesQuery = useQuery({
    queryKey: ["paper-notes", pdfViewer?.paperId ?? null],
    queryFn: () => apiClient.getPaperNotes(pdfViewer!.paperId),
    enabled: Boolean(pdfViewer?.paperId),
  });

  const searchMutation = useMutation({
    mutationFn: (q: string) => apiClient.searchPaperPdf(pdfViewer!.paperId, q),
    onSuccess: (res) => {
      setSearchResults(res);
    },
  });

  const createNoteMutation = useMutation({
    mutationFn: () =>
      apiClient.createPaperNote(pdfViewer!.paperId, {
        page_number: pdfViewer!.pageNumber,
        note_text: noteText.trim(),
        quote_text: quoteText.trim() ? quoteText.trim() : null,
        color: noteColor,
      }),
    onSuccess: () => {
      setNoteText("");
      setQuoteText("");
      void queryClient.invalidateQueries({ queryKey: ["paper-notes", pdfViewer?.paperId ?? null] });
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (note: PaperNote) => apiClient.deletePaperNote(note.id),
    onSuccess: (_res, note) => {
      void queryClient.invalidateQueries({ queryKey: ["paper-notes", pdfViewer?.paperId ?? null] });
      pushToast("info", t("pdfReader.noteDeleted"), {
        label: t("common.undo"),
        onClick: () => {
          void apiClient
            .createPaperNote(note.paper_id, {
              page_number: note.page_number,
              note_text: note.note_text,
              quote_text: note.quote_text,
              color: note.color,
            })
            .then(() => {
              void queryClient.invalidateQueries({ queryKey: ["paper-notes", note.paper_id] });
            });
        },
      });
    },
  });

  if (!pdfViewer) {
    return null;
  }

  const allNotes = Array.isArray(notesQuery.data) ? notesQuery.data : [];
  const visibleNotes =
    notesScope === "page"
      ? allNotes.filter((n) => n.page_number === pdfViewer.pageNumber)
      : allNotes;

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (q) searchMutation.mutate(q);
  };

  const handleCopyNoteWithCitation = async (note: PaperNote) => {
    const parts = [note.note_text];
    if (note.quote_text) {
      parts.push(`"${note.quote_text}"`);
    }
    parts.push(`[${title}, ${t("common.pageShort", { page: note.page_number })}]`);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(parts.join(" — "));
      }
      setCopiedNoteId(note.id);
      setTimeout(() => setCopiedNoteId(null), 2000);
    } catch {
      setCopiedNoteId(null);
    }
  };

  const title = pdfViewer.paperTitle ?? data?.paper_title ?? t("pdfReader.title");
  const totalPages = data?.page_count ?? null;
  const errorCode = error instanceof ApiClientError ? error.error_code : null;
  const errorMessage =
    error instanceof Error ? error.message : String(error ?? "");

  return (
    <aside
      aria-label={t("pdfReader.title")}
      style={{ width: pdfPanelWidth }}
      className="flex h-full min-w-[300px] max-w-[40vw] shrink-0 flex-col border-l border-slate-200 bg-white"
    >
      <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-600">
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span>{t("pdfReader.title")}</span>
          </div>
          <h2 className="mt-0.5 truncate text-xs font-semibold text-slate-900" title={title}>
            {title}
          </h2>
        </div>
        <button
          type="button"
          onClick={closePdfViewer}
          aria-label={t("pdfReader.close")}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPdfViewerPage(pdfViewer.pageNumber - 1)}
            disabled={pdfViewer.pageNumber <= 1 || isFetching}
            aria-label={t("pdfReader.prevPage")}
            className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="px-2 text-xs font-medium tabular-nums text-slate-700">
            {t("pdfReader.pageIndicator", {
              page: data?.page_number ?? pdfViewer.pageNumber,
              total: totalPages ?? "—",
            })}
          </span>
          <button
            type="button"
            onClick={() => setPdfViewerPage(pdfViewer.pageNumber + 1)}
            disabled={!totalPages || pdfViewer.pageNumber >= totalPages || isFetching}
            aria-label={t("pdfReader.nextPage")}
            className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1.0, Number((z - 0.25).toFixed(2))))}
            disabled={zoom <= 1.0 || isFetching}
            aria-label={t("pdfReader.zoomOut")}
            className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center text-[11px] font-medium tabular-nums text-slate-600">
            {Math.round((zoom / 2.0) * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3.0, Number((z + 0.25).toFixed(2))))}
            disabled={zoom >= 3.0 || isFetching}
            aria-label={t("pdfReader.zoomIn")}
            className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* PDF ici tam metin arama cubugu */}
      <div className="border-b border-slate-200 bg-white px-3.5 py-2">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("pdfReader.searchPlaceholder")}
              className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-7 pr-2 text-[11px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={!searchInput.trim() || searchMutation.isPending}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {searchMutation.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <span>{t("pdfReader.searchBtn")}</span>
            )}
          </button>
        </form>

        {searchResults && (
          <div className="mt-2 space-y-1.5 text-[11px]">
            {searchResults.matches.length === 0 ? (
              <div className="text-slate-500">{t("pdfReader.searchEmpty")}</div>
            ) : (
              <>
                <div className="font-medium text-indigo-800">
                  {t("pdfReader.searchMatches", {
                    total: searchResults.total_matches,
                    pages: searchResults.matches.length,
                  })}
                </div>
                <div className="max-h-28 space-y-1 overflow-y-auto">
                  {searchResults.matches.map((m) => (
                    <button
                      key={m.page_number}
                      type="button"
                      onClick={() =>
                        openPdfAtPage(pdfViewer.paperId, m.page_number, searchResults.query, title)
                      }
                      className="flex w-full items-start gap-2 rounded border border-slate-200 bg-slate-50/80 px-2 py-1 text-left hover:border-indigo-300 hover:bg-indigo-50/60"
                    >
                      <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-800">
                        {t("common.pageShort", { page: m.page_number })} ({m.match_count})
                      </span>
                      <span className="line-clamp-2 text-[10px] text-slate-600">{m.snippet}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {pdfViewer.quote && (
        <div className="border-b border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[11px]">
          <p className="line-clamp-2 italic text-slate-600">“{pdfViewer.quote}”</p>
          {data && (
            <div className="mt-1.5">
              {data.highlights.length > 0 ? (
                <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                  {t("pdfReader.quoteHighlightMatched", { count: data.highlights.length })}
                </span>
              ) : data.match_found ? (
                <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                  {t("pdfReader.quoteTextOnlyMatch")}
                </span>
              ) : (
                <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                  {t("pdfReader.quoteNotHighlighted")}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto bg-slate-100 p-3">
        {isLoading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            <span>{t("pdfReader.loading", { page: pdfViewer.pageNumber })}</span>
          </div>
        ) : isError ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            <div className="flex items-start gap-2">
              {errorCode === "PDF_FILE_MISSING" ? (
                <FileWarning className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-rose-900">
                  {errorCode === "PDF_FILE_MISSING"
                    ? t("pdfReader.errorMissingTitle")
                    : errorCode === "PDF_PAGE_OUT_OF_RANGE"
                      ? t("pdfReader.errorOutOfRangeTitle")
                      : t("common.unexpectedError")}
                </div>
                <p className="mt-1 text-rose-700">{errorMessage}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {errorCode === "PDF_PAGE_OUT_OF_RANGE" && (
                    <button
                      type="button"
                      onClick={() => setPdfViewerPage(1)}
                      className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100"
                    >
                      {t("pdfReader.jumpToFirstPage")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void refetch()}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{t("pdfReader.retry")}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : data ? (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded border border-slate-300 bg-white shadow-sm">
              <img
                src={data.image_data_url}
                alt={`${title} - ${data.page_number}`}
                className="block h-auto w-full select-none"
              />
              {data.highlights.map((box, index) => (
                <div
                  key={`${index}-${box.x}-${box.y}`}
                  data-testid="pdf-highlight-box"
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.w * 100}%`,
                    height: `${box.h * 100}%`,
                  }}
                  className="pointer-events-none absolute rounded-[2px] bg-amber-400/35 ring-1 ring-amber-500/80"
                />
              ))}
            </div>

            {data.page_text && (
              <div className="rounded-lg border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => setShowExtractedText((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <span>
                    {showExtractedText
                      ? t("pdfReader.hideExtractedText")
                      : t("pdfReader.showExtractedText")}
                  </span>
                  {showExtractedText ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {showExtractedText && (
                  <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap border-t border-slate-200 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-slate-700">
                    {data.page_text}
                  </pre>
                )}
              </div>
            )}

            {/* Kalici sayfa notlari ve vurgular */}
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <StickyNote className="h-3.5 w-3.5 text-indigo-600" />
                  <span>{t("pdfReader.notesTitle")}</span>
                </div>
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setNotesScope("page")}
                    className={`rounded px-2 py-0.5 font-medium ${
                      notesScope === "page" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600"
                    }`}
                  >
                    {t("pdfReader.notesCurrentPage")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotesScope("all")}
                    className={`rounded px-2 py-0.5 font-medium ${
                      notesScope === "all" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600"
                    }`}
                  >
                    {t("pdfReader.notesAllPages")} ({allNotes.length})
                  </button>
                </div>
              </div>

              <div className="mt-2.5 space-y-1.5">
                <textarea
                  rows={2}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder={t("pdfReader.notePlaceholder", { page: pdfViewer.pageNumber })}
                  className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
                <input
                  type="text"
                  value={quoteText}
                  onChange={(e) => setQuoteText(e.target.value)}
                  placeholder={t("pdfReader.quotePlaceholder")}
                  className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {(["amber", "sage", "sky", "rose"] as const).map((clr) => (
                      <button
                        key={clr}
                        type="button"
                        aria-label={clr}
                        onClick={() => setNoteColor(clr)}
                        className={`h-4 w-4 rounded-full ${NOTE_DOT_STYLE[clr]} ${
                          noteColor === clr ? "ring-2 ring-slate-800 ring-offset-1" : "opacity-70"
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!noteText.trim() || createNoteMutation.isPending}
                    onClick={() => createNoteMutation.mutate()}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{t("pdfReader.addNote")}</span>
                  </button>
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {visibleNotes.length === 0 ? (
                  <p className="text-[11px] text-slate-500">{t("pdfReader.notesEmpty")}</p>
                ) : (
                  visibleNotes.map((note) => (
                    <div
                      key={note.id}
                      className={`rounded-lg border p-2.5 text-[11px] ${NOTE_CARD_STYLE[note.color]}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setPdfViewerPage(note.page_number)}
                          className="rounded border border-current/25 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                        >
                          {t("common.pageShort", { page: note.page_number })}
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopyNoteWithCitation(note)}
                            title={t("pdfReader.copyNoteWithCitation")}
                            className="rounded p-1 hover:bg-white/60"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={deleteNoteMutation.isPending}
                            onClick={() => deleteNoteMutation.mutate(note)}
                            aria-label={t("common.delete")}
                            className="rounded p-1 text-rose-700 hover:bg-white/60"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      {note.quote_text && (
                        <blockquote className="mt-1 border-l-2 border-current/30 pl-2 italic opacity-85">
                          “{note.quote_text}”
                        </blockquote>
                      )}
                      <p className="mt-1 whitespace-pre-wrap leading-relaxed">{note.note_text}</p>
                      {copiedNoteId === note.id && (
                        <div className="mt-1 text-[10px] font-semibold text-emerald-800">
                          {t("pdfReader.noteCopied")}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
