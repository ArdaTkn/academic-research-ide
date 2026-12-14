import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookMarked,
  Check,
  ChevronDown,
  Columns2,
  Eye,
  FileDown,
  FilePlus2,
  FileText,
  FileUp,
  Loader2,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  ShieldCheck,
  Sparkles,
  Trash2,
  Type,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { ResizeHandle } from "@/components/ResizeHandle";
import { AuditDrawer } from "@/features/draft-critic/AuditDrawer";
import { getTextareaCaretCoords, type CaretCoords } from "@/features/draft-critic/caret";
import {
  buildBibliographyMarkdown,
  findCitationTrigger,
  insertCitationToken,
  type CitationTrigger,
} from "@/features/draft-critic/citations";
import { MarkdownPreview, type CitationLookupEntry } from "@/features/draft-critic/MarkdownPreview";
import {
  findParagraphIndexAtOffset,
  splitMarkdownParagraphs,
} from "@/features/draft-critic/paragraphs";
import { StyleProfileModal } from "@/features/draft-critic/StyleProfileModal";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  AuditFinding,
  AuditOverallStatus,
  AuditResult,
  CitationStyle,
  DraftExportFormat,
  RewriteGoal,
  RewriteParagraphResponse,
} from "@/types/contracts";

const PILL_STATUS: Record<AuditOverallStatus, string> = {
  supported: "border-emerald-300 bg-emerald-50 text-emerald-800",
  warning: "border-amber-300 bg-amber-50 text-amber-800",
  contradicted: "border-rose-300 bg-rose-50 text-rose-800",
  unsupported: "border-orange-300 bg-orange-50 text-orange-800",
};

export function DraftCriticTab() {
  const { t, locale, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const selectedDraftId = useWorkspaceStore((s) => s.selectedDraftId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const activeParagraphIndex = useWorkspaceStore((s) => s.activeParagraphIndex);
  const setActiveParagraphIndex = useWorkspaceStore((s) => s.setActiveParagraphIndex);
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const draftViewMode = useWorkspaceStore((s) => s.draftViewMode);
  const setDraftViewMode = useWorkspaceStore((s) => s.setDraftViewMode);
  const editorFont = useWorkspaceStore((s) => s.editorFont);
  const setEditorFont = useWorkspaceStore((s) => s.setEditorFont);
  const auditDrawerWidth = useWorkspaceStore((s) => s.auditDrawerWidth);
  const setAuditDrawerWidth = useWorkspaceStore((s) => s.setAuditDrawerWidth);
  const isAuditDrawerCollapsed = useWorkspaceStore((s) => s.isAuditDrawerCollapsed);
  const setAuditDrawerCollapsed = useWorkspaceStore((s) => s.setAuditDrawerCollapsed);
  const isZenMode = useWorkspaceStore((s) => s.isZenMode);
  const toggleZenMode = useWorkspaceStore((s) => s.toggleZenMode);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [title, setTitle] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [isStyleModalOpen, setStyleModalOpen] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [newDraftTitle, setNewDraftTitle] = useState("");
  const [showNewDraftForm, setShowNewDraftForm] = useState(false);
  const [citeTrigger, setCiteTrigger] = useState<CitationTrigger | null>(null);
  const [citeIndex, setCiteIndex] = useState(0);
  const [caretCoords, setCaretCoords] = useState<CaretCoords>({ top: 28, left: 16, lineHeight: 20 });
  const [citeNotice, setCiteNotice] = useState<string | null>(null);
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState(false);
  const [auditAllProgress, setAuditAllProgress] = useState<{ current: number; total: number } | null>(null);
  const [auditMode, setAuditMode] = useState<"fast" | "deep">("fast");
  const [rewriteResult, setRewriteResult] = useState<RewriteParagraphResponse | null>(null);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>("apa7");
  const [isExportMenuOpen, setExportMenuOpen] = useState(false);
  const [ingestLinkedPdfs, setIngestLinkedPdfs] = useState(true);

  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const lastDeletedDraftRef = useRef<{
    title: string;
    content_markdown: string;
    project_id: string | null;
  } | null>(null);

  useEffect(() => {
    setRewriteResult(null);
  }, [selectedDraftId, activeParagraphIndex]);

  useEffect(() => {
    if (!isExportMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isExportMenuOpen]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const loadedDraftIdRef = useRef<string | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);

  const draftsQuery = useQuery({
    queryKey: ["drafts", activeProjectId],
    queryFn: () => apiClient.getDrafts(activeProjectId),
  });

  const profilesQuery = useQuery({
    queryKey: ["style-profiles"],
    queryFn: () => apiClient.getStyleProfiles(),
  });

  const citationLookupQuery = useQuery({
    queryKey: ["citation-suggestions", ""],
    queryFn: () => apiClient.searchCitations("", 50),
  });

  const citationLookup = useMemo(() => {
    const map = new Map<string, CitationLookupEntry>();
    for (const s of citationLookupQuery.data ?? []) {
      map.set(s.citation_key, {
        paperId: s.paper_id,
        title: s.title,
        inlineLabel: s.inline_label,
      });
    }
    return map;
  }, [citationLookupQuery.data]);

  const drafts = draftsQuery.data ?? [];

  // İlk açılışta mevcut ilk taslağı otomatik seç
  useEffect(() => {
    if (!selectedDraftId && drafts.length > 0) {
      setSelectedDraftId(drafts[0].id);
    }
  }, [selectedDraftId, drafts, setSelectedDraftId]);

  const activeDraft = useMemo(
    () => drafts.find((d) => d.id === selectedDraftId) ?? null,
    [drafts, selectedDraftId]
  );

  useEffect(() => {
    setConfirmDeleteDraft(false);
  }, [selectedDraftId]);

  useEffect(() => {
    if (activeDraft && loadedDraftIdRef.current !== activeDraft.id) {
      loadedDraftIdRef.current = activeDraft.id;
      setTitle(activeDraft.title);
      setMarkdown(activeDraft.content_markdown);
      setIsDirty(false);
      setAuditError(null);
    } else if (!activeDraft && drafts.length === 0) {
      loadedDraftIdRef.current = null;
      setTitle("");
      setMarkdown("");
      setIsDirty(false);
    }
  }, [activeDraft, drafts.length]);

  const auditsQuery = useQuery({
    queryKey: ["draft-audits", selectedDraftId, locale],
    queryFn: () => apiClient.getDraftAudits(selectedDraftId!),
    enabled: Boolean(selectedDraftId),
  });

  const saveMutation = useMutation({
    mutationFn: (payload: { draftId: string; title: string; content_markdown: string }) =>
      apiClient.updateDraft(payload.draftId, {
        title: payload.title,
        content_markdown: payload.content_markdown,
      }),
    onSuccess: (updated) => {
      setIsDirty(false);
      queryClient.setQueryData(["drafts", activeProjectId], (prev: typeof drafts | undefined) =>
        (prev ?? []).map((d) => (d.id === updated.id ? updated : d))
      );
    },
  });

  useEffect(() => {
    if (!isDirty || !selectedDraftId) return;
    const timer = setTimeout(() => {
      saveMutation.mutate({
        draftId: selectedDraftId,
        title: title.trim() || t("draft.untitled"),
        content_markdown: markdown,
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [isDirty, selectedDraftId, title, markdown]);

  const createDraftMutation = useMutation({
    mutationFn: (draftTitle: string) =>
      apiClient.createDraft({
        title: draftTitle.trim() || t("draft.defaultFirstTitle"),
        content_markdown: "",
        project_id: activeProjectId,
      }),
    onSuccess: (created) => {
      setShowNewDraftForm(false);
      setNewDraftTitle("");
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
      loadedDraftIdRef.current = null;
      setSelectedDraftId(created.id);
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: (draftId: string) => apiClient.deleteDraft(draftId),
    onSuccess: (_res, deletedId) => {
      loadedDraftIdRef.current = null;
      if (selectedDraftId === deletedId) {
        setSelectedDraftId(null);
      }
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
      const snap = lastDeletedDraftRef.current;
      lastDeletedDraftRef.current = null;
      if (snap) {
        pushToast("info", t("draft.deletedNotice", { title: snap.title }), {
          label: t("common.undo"),
          onClick: () => {
            void apiClient.createDraft(snap).then((restored) => {
              void queryClient.invalidateQueries({ queryKey: ["drafts"] });
              loadedDraftIdRef.current = null;
              setSelectedDraftId(restored.id);
            });
          },
        });
      }
    },
  });

  const auditMutation = useMutation({
    mutationFn: (vars: { draftId: string; paragraphIndex: number; paragraphText: string; forceRefresh: boolean }) =>
      apiClient.auditDraftParagraph(vars.draftId, {
        paragraph_index: vars.paragraphIndex,
        paragraph_text: vars.paragraphText,
        force_refresh: vars.forceRefresh,
        mode: auditMode,
        locale,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["draft-audits", vars.draftId] });
    },
    onSuccess: (result) => {
      setAuditError(null);
      queryClient.setQueryData(["draft-audits", result.draft_id, locale], (prev: AuditResult[] | undefined) => {
        const list = prev ?? [];
        const filtered = list.filter((r) => r.paragraph_index !== result.paragraph_index);
        return [...filtered, result].sort((a, b) => a.paragraph_index - b.paragraph_index);
      });
    },
    onError: (err) => {
      setAuditError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("draft.auditFailed")
      );
    },
  });

  const rewriteMutation = useMutation({
    mutationFn: (vars: { draftId: string; paragraphText: string; goal: RewriteGoal }) =>
      apiClient.rewriteDraftParagraph(vars.draftId, {
        paragraph_text: vars.paragraphText,
        style_profile_id: activeProfile?.id ?? null,
        goal: vars.goal,
        locale,
      }),
    onSuccess: (res) => {
      setAuditError(null);
      setRewriteResult(res);
    },
    onError: (err) => {
      setAuditError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("draft.auditFailed")
      );
    },
  });

  const dismissMutation = useMutation({
    mutationFn: (finding: AuditFinding) =>
      apiClient.dismissAuditFinding(finding.id, !finding.is_dismissed),
    onSuccess: (updatedFinding) => {
      queryClient.setQueryData(["draft-audits", selectedDraftId, locale], (prev: AuditResult[] | undefined) =>
        (prev ?? []).map((res) =>
          res.id === updatedFinding.audit_result_id
            ? {
                ...res,
                findings: res.findings.map((f) => (f.id === updatedFinding.id ? updatedFinding : f)),
              }
            : res
        )
      );
    },
  });

  const citeSuggestionsQuery = useQuery({
    queryKey: ["citation-suggestions", citeTrigger?.query ?? ""],
    queryFn: () => apiClient.searchCitations(citeTrigger?.query ?? ""),
    enabled: citeTrigger !== null,
  });
  const citeSuggestions = citeSuggestionsQuery.data ?? [];

  useEffect(() => {
    setCiteIndex(0);
  }, [citeTrigger?.query]);

  useEffect(() => {
    if (pendingCursorRef.current !== null && textareaRef.current) {
      const pos = pendingCursorRef.current;
      pendingCursorRef.current = null;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(pos, pos);
    }
  }, [markdown]);

  const applyCitation = (citationKey: string) => {
    if (!citeTrigger) return;
    const result = insertCitationToken(markdown, citeTrigger, citationKey);
    pendingCursorRef.current = result.cursor;
    setMarkdown(result.text);
    setIsDirty(true);
    setCiteTrigger(null);
  };

  const bibliographyMutation = useMutation({
    mutationFn: (draftId: string) =>
      apiClient.generateBibliography(draftId, citationStyle),
    onSuccess: (res) => {
      if (res.entries.length === 0) {
        setCiteNotice(t("cite.bibliographyEmpty"));
        return;
      }
      const block = buildBibliographyMarkdown(
        t("cite.bibliographyHeading"),
        res.entries.map((e) => e.formatted_reference),
      );
      setMarkdown((prev) => prev.replace(/\s*$/, "") + block);
      setIsDirty(true);
      const base = t("cite.bibliographyInserted", { count: res.entries.length });
      setCiteNotice(
        res.unresolved_keys.length > 0
          ? `${base} ${t("cite.unresolvedKeys", { keys: res.unresolved_keys.join(", ") })}`
          : base,
      );
    },
    onError: (err) => {
      setCiteNotice(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("cite.bibliographyFailed"),
      );
    },
  });

  const exportMutation = useMutation({
    mutationFn: (format: "bibtex" | "ris") => apiClient.downloadCitationExport(format),
    onError: (err) => {
      setCiteNotice(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("cite.bibliographyFailed"));
    },
  });

  const manuscriptExportMutation = useMutation({
    mutationFn: (format: DraftExportFormat) =>
      apiClient.downloadDraftExport(selectedDraftId!, format, citationStyle),
    onSuccess: (_res, format) => {
      const label =
        format === "docx"
          ? t("draft.exportDocx")
          : format === "latex"
            ? t("draft.exportLatex")
            : t("draft.exportLatexZip");
      setCiteNotice(t("draft.exportDone", { format: label }));
    },
    onError: (err) => {
      setCiteNotice(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("draft.exportFailed"),
      );
    },
  });

  const importMutation = useMutation({
    mutationFn: (file: File) =>
      apiClient.importCitations(file, {
        ingest_linked_pdfs: ingestLinkedPdfs,
        project_id: activeProjectId,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
      if ((res.linked_pdfs_enqueued ?? 0) > 0) {
        void queryClient.invalidateQueries({ queryKey: ["papers"] });
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
        setCiteNotice(
          t("cite.importSummaryWithPdfs", {
            imported: res.imported,
            matched: res.matched,
            skipped: res.skipped,
            pdfs: res.linked_pdfs_enqueued ?? 0,
          }),
        );
      } else {
        setCiteNotice(
          t("cite.importSummary", {
            imported: res.imported,
            matched: res.matched,
            skipped: res.skipped,
          }),
        );
      }
    },
    onError: (err) => {
      setCiteNotice(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("cite.importFailed"));
    },
  });


  const paragraphs = useMemo(() => splitMarkdownParagraphs(markdown), [markdown]);
  const activeParagraph = paragraphs[activeParagraphIndex] ?? paragraphs[0] ?? null;
  const resolvedParagraphIndex = activeParagraph?.index ?? 0;

  const auditsByIndex = useMemo(() => {
    const map = new Map<number, AuditResult>();
    for (const r of auditsQuery.data ?? []) {
      map.set(r.paragraph_index, r);
    }
    return map;
  }, [auditsQuery.data]);

  const activeAudit = auditsByIndex.get(resolvedParagraphIndex) ?? null;
  const activeProfile = (profilesQuery.data ?? []).find((p) => p.is_active) ?? null;

  const editorFontClass =
    editorFont === "serif"
      ? "font-academic text-[15px] leading-7"
      : "font-sans text-sm leading-relaxed";

  const stats = useMemo(() => {
    const totalWords = paragraphs.reduce((acc, p) => acc + p.wordCount, 0);
    const totalChars = markdown.length;
    const citationMatches = markdown.match(/\[@[A-Za-z0-9_.:-]+[^\]]*\]/g) ?? [];
    const readMinutes = totalWords > 0 ? Math.max(1, Math.ceil(totalWords / 200)) : 0;
    return {
      words: totalWords,
      chars: totalChars,
      paragraphs: paragraphs.length,
      citations: citationMatches.length,
      readMinutes,
    };
  }, [markdown, paragraphs]);

  const handleTriggerAudit = (forceRefresh = false) => {
    if (!selectedDraftId || !activeParagraph) return;
    auditMutation.mutate({
      draftId: selectedDraftId,
      paragraphIndex: activeParagraph.index,
      paragraphText: activeParagraph.text,
      forceRefresh,
    });
  };

  const handleAuditAll = async () => {
    if (!selectedDraftId || paragraphs.length === 0 || auditAllProgress) return;
    setAuditError(null);
    setAuditAllProgress({ current: 0, total: paragraphs.length });
    try {
      for (let i = 0; i < paragraphs.length; i += 1) {
        const para = paragraphs[i];
        setAuditAllProgress({ current: i + 1, total: paragraphs.length });
        const result = await apiClient.auditDraftParagraph(selectedDraftId, {
          paragraph_index: para.index,
          paragraph_text: para.text,
          force_refresh: false,
          mode: auditMode,
          locale,
        });
        queryClient.setQueryData(
          ["draft-audits", result.draft_id, locale],
          (prev: AuditResult[] | undefined) => {
            const list = prev ?? [];
            const filtered = list.filter((r) => r.paragraph_index !== result.paragraph_index);
            return [...filtered, result].sort((a, b) => a.paragraph_index - b.paragraph_index);
          },
        );
      }
    } catch (err) {
      setAuditError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("draft.auditFailed"),
      );
    } finally {
      setAuditAllProgress(null);
    }
  };

  const handleInsertCitation = async (paperId: string, pageNumber: number | null) => {
    let key: string | null = null;
    for (const s of citationLookupQuery.data ?? []) {
      if (s.paper_id === paperId && s.citation_key) {
        key = s.citation_key;
        break;
      }
    }
    if (!key) {
      try {
        const detail = await apiClient.getPaperDetail(paperId);
        key = detail.paper.citation_key ?? null;
      } catch {
        key = null;
      }
    }
    if (!key || !activeParagraph) return;

    const token = pageNumber ? `[@${key}, p. ${pageNumber}]` : `[@${key}]`;
    const targetPara = activeParagraph;
    const beforePara = markdown.slice(0, targetPara.startOffset);
    const paraBody = markdown.slice(targetPara.startOffset, targetPara.endOffset);
    const afterPara = markdown.slice(targetPara.endOffset);

    if (paraBody.includes(`@${key}`)) return;

    const trailingPunctMatch = /([.!?]+)$/.exec(paraBody);
    const updatedPara = trailingPunctMatch
      ? `${paraBody.slice(0, trailingPunctMatch.index)} ${token}${trailingPunctMatch[1]}`
      : `${paraBody} ${token}`;

    setMarkdown(`${beforePara}${updatedPara}${afterPara}`);
    setIsDirty(true);
    setCiteNotice(t("cite.insertedNotice", { token, index: targetPara.index + 1 }));
  };

  const handleTriggerRewrite = (goal: RewriteGoal) => {
    if (!selectedDraftId || !activeParagraph) return;
    rewriteMutation.mutate({
      draftId: selectedDraftId,
      paragraphText: activeParagraph.text,
      goal,
    });
  };

  const handleApplyRewrite = (rewrittenText: string) => {
    if (!activeParagraph) return;
    const normalized = markdown.replace(/\r\n/g, "\n");
    const nextText =
      normalized.slice(0, activeParagraph.startOffset) +
      rewrittenText +
      normalized.slice(activeParagraph.endOffset);
    setMarkdown(nextText);
    setIsDirty(true);
    setRewriteResult(null);
    setCiteNotice(t("rewrite.appliedNotice"));
  };

  const syncCursorParagraph = () => {
    const el = textareaRef.current;
    if (!el || paragraphs.length === 0) return;
    const idx = findParagraphIndexAtOffset(paragraphs, el.selectionStart ?? 0);
    if (idx !== activeParagraphIndex) {
      setActiveParagraphIndex(idx);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#f3ece0]">
      <div className="border-b border-[#dfd5c3] bg-[#faf6ee]">
        {/* Gruplandırılmış Modern Araç Çubuğu */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
          {/* Grup 1 & 2: Belge + Görünüm & Stil */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] p-1">
              <select
                aria-label={t("draft.selectAria")}
                value={selectedDraftId ?? ""}
                onChange={(e) => {
                  loadedDraftIdRef.current = null;
                  setSelectedDraftId(e.target.value || null);
                }}
                className="max-w-[175px] rounded-lg bg-transparent px-2 py-1 text-xs font-medium text-[#2b241b] focus:outline-none"
              >
                {drafts.length === 0 && <option value="">{t("draft.none")}</option>}
                {drafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowNewDraftForm((v) => !v)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 py-1 text-xs font-medium text-[#4c4134] transition hover:bg-[#efe7d8]"
              >
                <FilePlus2 className="h-3.5 w-3.5 text-[#935711]" />
                <span>{t("draft.newDraft")}</span>
              </button>

              {selectedDraftId &&
                (confirmDeleteDraft ? (
                  <div className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#dfb3aa] bg-[#f7e9e6] px-2 py-0.5 text-[11px]">
                    <span className="font-medium text-[#6e2018]">{t("draft.confirmDelete")}</span>
                    <button
                      type="button"
                      onClick={() => {
                        lastDeletedDraftRef.current = {
                          title: title || t("draft.defaultFirstTitle"),
                          content_markdown: markdown,
                          project_id: activeProjectId,
                        };
                        setConfirmDeleteDraft(false);
                        deleteDraftMutation.mutate(selectedDraftId);
                      }}
                      disabled={deleteDraftMutation.isPending}
                      className="rounded bg-[#a13428] px-1.5 py-0.5 font-medium text-[#fffdf8] hover:bg-[#87281e] disabled:opacity-60"
                    >
                      {t("common.confirm")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDraft(false)}
                      className="rounded px-1.5 py-0.5 text-[#5f5242] hover:bg-[#efe7d8]"
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteDraft(true)}
                    disabled={deleteDraftMutation.isPending}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-medium text-[#a13428] transition hover:bg-[#f7e9e6]"
                    title={t("draft.deleteTooltip")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ))}
            </div>

            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStyleModalOpen(true)}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-xl border border-[#dfc088] bg-[#f7ebd4]/75 px-2.5 text-[11px] font-medium text-[#7b460c] transition hover:bg-[#efdcb7]"
              >
                <Sparkles className="h-3 w-3" />
                <span>{t("draft.styleBtn", { name: activeProfile ? activeProfile.name : t("draft.styleDefine") })}</span>
              </button>

              <div className="inline-flex items-center rounded-xl border border-[#dfd5c3] bg-[#efe7d8] p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setDraftViewMode("edit")}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 transition ${
                    draftViewMode === "edit"
                      ? "bg-[#faf6ee] text-[#7b460c] shadow-2xs"
                      : "text-[#5f5242] hover:text-[#2b241b]"
                  }`}
                >
                  <Pencil className="h-3 w-3" />
                  <span>{t("draft.edit")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraftViewMode("split")}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 transition ${
                    draftViewMode === "split"
                      ? "bg-[#faf6ee] text-[#7b460c] shadow-2xs"
                      : "text-[#5f5242] hover:text-[#2b241b]"
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  <span>{t("draft.split")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraftViewMode("preview")}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 transition ${
                    draftViewMode === "preview"
                      ? "bg-[#faf6ee] text-[#7b460c] shadow-2xs"
                      : "text-[#5f5242] hover:text-[#2b241b]"
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>{t("draft.preview")}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setEditorFont(editorFont === "sans" ? "serif" : "sans")}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] px-2.5 text-[11px] font-medium text-[#4c4134] transition hover:bg-[#f3ece0]"
              >
                <Type className="h-3 w-3 text-[#746653]" />
                <span>{editorFont === "serif" ? t("draft.fontSerif") : t("draft.fontSans")}</span>
              </button>

              {selectedDraftId && (
                <span className="hidden items-center gap-1 whitespace-nowrap px-1 text-[11px] text-[#746653] xl:inline-flex">
                  {saveMutation.isPending ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> {t("draft.saving")}
                    </>
                  ) : isDirty ? (
                    t("draft.unsaved")
                  ) : (
                    <>
                      <Check className="h-3 w-3 text-[#2f6842]" /> {t("draft.saved")}
                    </>
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Grup 3 & 4: Atıf / Dışa Aktarım + Denetim CTA */}
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedDraftId && (
              <div className="inline-flex items-center gap-1 rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] p-0.5">
                <select
                  aria-label={t("cite.styleLabel")}
                  value={citationStyle}
                  onChange={(e) => setCitationStyle(e.target.value as CitationStyle)}
                  className="rounded-lg bg-transparent px-2 py-1 text-[11px] font-medium text-[#2b241b] focus:outline-none"
                >
                  <option value="apa7">{t("cite.style.apa7")}</option>
                  <option value="ieee">{t("cite.style.ieee")}</option>
                  <option value="chicago">{t("cite.style.chicago")}</option>
                  <option value="mla">{t("cite.style.mla")}</option>
                  <option value="vancouver">{t("cite.style.vancouver")}</option>
                </select>

                <button
                  type="button"
                  onClick={() => bibliographyMutation.mutate(selectedDraftId)}
                  disabled={bibliographyMutation.isPending}
                  title={t("cite.insertHint")}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#bad2b5] bg-[#ebf2ea] px-2.5 py-1 text-[11px] font-medium text-[#1d4229] transition hover:bg-[#d9e7d6] disabled:opacity-50"
                >
                  {bibliographyMutation.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <BookMarked className="h-3 w-3" />
                  )}
                  <span>{t("cite.bibliographyBtn")}</span>
                </button>
              </div>
            )}

            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setExportMenuOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] px-2.5 text-[11px] font-medium text-[#4c4134] transition hover:bg-[#f3ece0]"
              >
                <FileDown className="h-3 w-3 text-[#935711]" />
                <span>{t("draft.exportMenu")}</span>
                <ChevronDown className="h-3 w-3 text-[#746653]" />
              </button>

              {isExportMenuOpen && (
                <div className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-xl border border-[#cfc2ac] bg-[#faf6ee] p-1.5 text-xs shadow-lg">
                  {selectedDraftId &&
                    (["docx", "latex", "latex_zip"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={manuscriptExportMutation.isPending}
                        onClick={() => {
                          setExportMenuOpen(false);
                          manuscriptExportMutation.mutate(fmt);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[#2b241b] hover:bg-[#f7ebd4] hover:text-[#7b460c] disabled:opacity-50"
                      >
                        <FileDown className="h-3.5 w-3.5 text-[#935711]" />
                        <span>
                          {fmt === "docx"
                            ? t("draft.exportDocx")
                            : fmt === "latex"
                              ? t("draft.exportLatex")
                              : t("draft.exportLatexZip")}
                        </span>
                      </button>
                    ))}
                  {selectedDraftId && <div className="my-1 border-t border-[#dfd5c3]" />}
                  {(["bibtex", "ris"] as const).map((format) => (
                    <button
                      key={format}
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        exportMutation.mutate(format);
                      }}
                      disabled={exportMutation.isPending}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[#2b241b] hover:bg-[#f3ece0] disabled:opacity-50"
                    >
                      <FileDown className="h-3.5 w-3.5 text-[#746653]" />
                      <span>{format === "bibtex" ? t("cite.exportBibtex") : t("cite.exportRis")}</span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-[#dfd5c3]" />
                  <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[10px] text-[#5f5242] hover:bg-[#f3ece0]">
                    <input
                      type="checkbox"
                      checked={ingestLinkedPdfs}
                      onChange={(e) => setIngestLinkedPdfs(e.target.checked)}
                      className="rounded border-[#cfc2ac] accent-[#935711]"
                    />
                    <span>{t("citations.importLinkedPdfs")}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      importFileRef.current?.click();
                    }}
                    disabled={importMutation.isPending}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[#2b241b] hover:bg-[#f3ece0] disabled:opacity-50"
                  >
                    <FileUp className="h-3.5 w-3.5 text-[#746653]" />
                    <span>{t("cite.importBtn")}</span>
                  </button>
                </div>
              )}
            </div>

            <input
              ref={importFileRef}
              type="file"
              accept=".bib,.ris"
              aria-label={t("cite.importAria")}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) importMutation.mutate(file);
                e.target.value = "";
              }}
            />

            <button
              type="button"
              disabled={!selectedDraftId || !activeParagraph || auditMutation.isPending || Boolean(auditAllProgress)}
              onClick={() => handleTriggerAudit(false)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#935711] px-3 text-xs font-medium text-[#fffdf8] shadow-2xs transition hover:bg-[#7b460c] disabled:opacity-50"
            >
              {auditMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>{t("draft.auditParagraph")}</span>
            </button>

            {selectedDraftId && paragraphs.length > 1 && (
              <button
                type="button"
                disabled={Boolean(auditAllProgress) || auditMutation.isPending}
                onClick={() => void handleAuditAll()}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-xl border border-[#dfc088] bg-[#f7ebd4]/80 px-2.5 text-[11px] font-medium text-[#7b460c] transition hover:bg-[#efdcb7] disabled:opacity-50"
              >
                {auditAllProgress && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>
                  {auditAllProgress
                    ? t("draft.auditingAllProgress", {
                        current: auditAllProgress.current,
                        total: auditAllProgress.total,
                      })
                    : t("draft.auditAll")}
                </span>
              </button>
            )}

            {!isZenMode && (
              <button
                type="button"
                onClick={() => setAuditDrawerCollapsed(!isAuditDrawerCollapsed)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] text-[#4c4134] transition hover:bg-[#f3ece0]"
                title={t("layout.toggleAuditDrawer")}
                aria-label={t("layout.toggleAuditDrawer")}
              >
                {isAuditDrawerCollapsed ? (
                  <PanelRightOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelRightClose className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={toggleZenMode}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] text-[#4c4134] transition hover:bg-[#f3ece0]"
              title={t("layout.zenMode")}
              aria-label={t("layout.zenMode")}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {showNewDraftForm && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-indigo-50/40 px-5 py-2.5 text-xs">
          <input
            type="text"
            value={newDraftTitle}
            onChange={(e) => setNewDraftTitle(e.target.value)}
            placeholder={t("draft.newTitlePlaceholder")}
            className="w-80 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => createDraftMutation.mutate(newDraftTitle)}
            disabled={createDraftMutation.isPending}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700"
          >
            {t("common.create")}
          </button>
          <button
            type="button"
            onClick={() => setShowNewDraftForm(false)}
            className="rounded-lg px-2.5 py-1.5 text-slate-600 hover:bg-slate-200"
          >
            {t("common.cancel")}
          </button>
        </div>
      )}

      {citeNotice && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-emerald-50/60 px-5 py-2 text-xs text-emerald-900">
          <span className="min-w-0 truncate">{citeNotice}</span>
          <button
            type="button"
            onClick={() => setCiteNotice(null)}
            className="shrink-0 rounded px-2 py-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            ✕
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-8 py-6">
          {draftsQuery.isLoading ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-600" />
              {t("draft.loading")}
            </div>
          ) : !selectedDraftId ? (
            <div className="mx-auto my-auto max-w-md rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <FileText className="mx-auto mb-3 h-9 w-9 text-slate-300" />
              <div className="text-sm font-semibold text-slate-900">{t("draft.emptyTitle")}</div>
              <p className="mt-1 text-xs text-slate-500">{t("draft.emptySubtitle")}</p>
              <button
                type="button"
                onClick={() => createDraftMutation.mutate(t("draft.defaultFirstTitle"))}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                <span>{t("draft.createFirst")}</span>
              </button>
            </div>
          ) : (
            <div
              className={`mx-auto flex w-full flex-1 flex-col gap-4 ${
                draftViewMode === "split" ? "max-w-6xl" : "max-w-3xl"
              }`}
            >
              <input
                type="text"
                aria-label={t("draft.titleAria")}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setIsDirty(true);
                }}
                placeholder={t("draft.titlePlaceholder")}
                className="font-academic border-b border-slate-200 bg-transparent pb-2.5 text-2xl font-semibold tracking-tight text-slate-900 focus:border-indigo-500 focus:outline-none"
              />

              {paragraphs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">{t("draft.paragraphsLabel")}</span>
                  {paragraphs.map((p) => {
                    const audit = auditsByIndex.get(p.index);
                    const isActive = p.index === resolvedParagraphIndex;
                    const statusCls = audit
                      ? PILL_STATUS[audit.overall_status]
                      : "border-slate-200 bg-white text-slate-600";
                    return (
                      <button
                        key={p.index}
                        type="button"
                        onClick={() => setActiveParagraphIndex(p.index)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums transition ${statusCls} ${
                          isActive ? "ring-2 ring-indigo-400" : ""
                        }`}
                      >
                        P{p.index + 1} ({p.wordCount}{t("draft.paragraphWordSuffix")})
                      </button>
                    );
                  })}
                </div>
              )}

              <div
                className={`min-h-[460px] flex-1 gap-4 ${
                  draftViewMode === "split" ? "grid grid-cols-1 lg:grid-cols-2" : "flex flex-col"
                }`}
              >
                {draftViewMode !== "preview" && (
                  <div className="relative flex min-h-[460px] flex-1 flex-col">
                    <textarea
                      ref={textareaRef}
                      aria-label={t("draft.editorAria")}
                      value={markdown}
                      onChange={(e) => {
                        const val = e.target.value;
                        const cursorPos = e.target.selectionStart ?? 0;
                        setMarkdown(val);
                        setIsDirty(true);
                        const nextParagraphs = splitMarkdownParagraphs(val);
                        const nextIdx = findParagraphIndexAtOffset(nextParagraphs, cursorPos);
                        setActiveParagraphIndex(nextIdx);
                        const trigger = findCitationTrigger(val, cursorPos);
                        setCiteTrigger(trigger);
                        if (trigger && textareaRef.current) {
                          setCaretCoords(getTextareaCaretCoords(textareaRef.current, cursorPos));
                        }
                      }}
                      onClick={(e) => {
                        syncCursorParagraph();
                        const el = e.currentTarget;
                        const cursorPos = el.selectionStart ?? 0;
                        const trigger = findCitationTrigger(el.value, cursorPos);
                        setCiteTrigger(trigger);
                        if (trigger) {
                          setCaretCoords(getTextareaCaretCoords(el, cursorPos));
                        }
                      }}
                      onKeyUp={syncCursorParagraph}
                      onKeyDown={(e) => {
                        if (citeTrigger) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setCiteIndex((i) => Math.min(i + 1, citeSuggestions.length - 1));
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setCiteIndex((i) => Math.max(i - 1, 0));
                            return;
                          }
                          if ((e.key === "Enter" || e.key === "Tab") && !(e.metaKey || e.ctrlKey)) {
                            if (citeSuggestions.length > 0) {
                              e.preventDefault();
                              const pick = citeSuggestions[Math.min(citeIndex, citeSuggestions.length - 1)];
                              applyCitation(pick.citation_key);
                            }
                            return;
                          }
                          if (e.key === "Escape") {
                            setCiteTrigger(null);
                            return;
                          }
                        }
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          handleTriggerAudit(false);
                        }
                      }}
                      placeholder={t("draft.editorPlaceholder")}
                      className={`min-h-[460px] flex-1 resize-none rounded-2xl border border-slate-200 bg-white p-7 text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none ${editorFontClass}`}
                    />

                    {citeTrigger && (
                      <div
                        role="listbox"
                        aria-label={t("cite.suggestionsAria")}
                        style={{ top: caretCoords.top, left: caretCoords.left }}
                        className="absolute z-30 max-h-56 w-80 max-w-[92%] overflow-y-auto rounded-xl border border-indigo-200 bg-white shadow-xl"
                      >
                        {citeSuggestionsQuery.isLoading ? (
                          <div className="flex items-center gap-2 px-3 py-2 text-xs text-slate-500">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                            {t("draft.loading")}
                          </div>
                        ) : citeSuggestions.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-500">{t("cite.noResults")}</div>
                        ) : (
                          citeSuggestions.map((s, i) => (
                            <button
                              key={s.paper_id ?? s.external_reference_id ?? s.citation_key}
                              type="button"
                              role="option"
                              aria-selected={i === citeIndex}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applyCitation(s.citation_key);
                              }}
                              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition ${
                                i === citeIndex ? "bg-indigo-50" : "hover:bg-slate-50"
                              }`}
                            >
                              <span className="min-w-0 truncate font-medium text-slate-800">{s.title}</span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                {s.source === "external_reference" && (
                                  <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                    {t("cite.sourceExternal")}
                                  </span>
                                )}
                                <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] text-indigo-800">
                                  {s.inline_label}
                                </span>
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {draftViewMode !== "edit" && (
                  <MarkdownPreview
                    paragraphs={paragraphs}
                    auditsByIndex={auditsByIndex}
                    activeParagraphIndex={resolvedParagraphIndex}
                    onSelectParagraph={(idx) => setActiveParagraphIndex(idx)}
                    citationLookup={citationLookup}
                    onClickCitation={(paperId) => focusPaperDetail(paperId)}
                    fontClass={editorFontClass}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-[11px] text-slate-500 tabular-nums">
                <div className="flex flex-wrap items-center gap-3">
                  <span>{t("draft.statusWords", { count: formatNumber(stats.words) })}</span>
                  <span>·</span>
                  <span>{t("draft.statusChars", { count: formatNumber(stats.chars) })}</span>
                  <span>·</span>
                  <span>{t("draft.statusParagraphs", { count: formatNumber(stats.paragraphs) })}</span>
                  <span>·</span>
                  <span>{t("draft.statusCitations", { count: formatNumber(stats.citations) })}</span>
                  <span>·</span>
                  <span>{t("draft.statusReadTime", { minutes: formatNumber(stats.readMinutes) })}</span>
                </div>
                {activeProfile && (
                  <span className="truncate font-medium text-indigo-700">
                    {t("draft.styleBtn", { name: activeProfile.name })}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {!isAuditDrawerCollapsed && !isZenMode && (
          <ResizeHandle
            side="right"
            ariaLabel={t("layout.resizeAudit")}
            onResize={(dx) => setAuditDrawerWidth(auditDrawerWidth + dx)}
            onReset={() => setAuditDrawerWidth(320)}
          />
        )}

        <AuditDrawer
          activeParagraphIndex={resolvedParagraphIndex}
          activeParagraphText={activeParagraph?.text ?? ""}
          auditResult={activeAudit}
          isAuditing={auditMutation.isPending}
          auditError={auditError}
          auditMode={auditMode}
          onChangeAuditMode={setAuditMode}
          onAudit={handleTriggerAudit}
          onDismissFinding={(finding) => dismissMutation.mutate(finding)}
          onInsertCitation={(paperId, pageNumber) => void handleInsertCitation(paperId, pageNumber)}
          rewriteResult={rewriteResult}
          isRewriting={rewriteMutation.isPending}
          onRewrite={handleTriggerRewrite}
          onApplyRewrite={handleApplyRewrite}
          onDismissRewrite={() => setRewriteResult(null)}
          width={auditDrawerWidth}
          isCollapsed={isAuditDrawerCollapsed || isZenMode}
        />
      </div>

      <StyleProfileModal isOpen={isStyleModalOpen} onClose={() => setStyleModalOpen(false)} />
    </div>
  );
}
