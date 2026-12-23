import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  FlaskConical,
  Globe,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  AutopilotDraftResponse,
  AutopilotSynthesisResponse,
  CitationStyle,
  HarvestCandidate,
  HarvestSource,
  JournalRecommendation,
  PreReviewResponse,
} from "@/types/contracts";

type StepId = 1 | 2 | 3 | 4 | 5;

const ALL_SOURCES: Array<{ id: HarvestSource; label: string }> = [
  { id: "openalex", label: "OpenAlex" },
  { id: "arxiv", label: "arXiv" },
  { id: "semantic_scholar", label: "Semantic Scholar" },
  { id: "europe_pmc", label: "Europe PMC" },
];

export function AutopilotTab() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);

  const [step, setStep] = useState<StepId>(1);

  // Step 1: Harvest
  const [topic, setTopic] = useState("");
  const [yearFrom, setYearFrom] = useState("2019");
  const [oaOnly, setOaOnly] = useState(false);
  const [sources, setSources] = useState<HarvestSource[]>([
    "openalex",
    "arxiv",
    "semantic_scholar",
    "europe_pmc",
  ]);
  const [candidates, setCandidates] = useState<HarvestCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [harvestStats, setHarvestStats] = useState<{ total: number; unique: number } | null>(null);
  const [harvestWarnings, setHarvestWarnings] = useState<string[]>([]);
  const [newProjectName, setNewProjectName] = useState("");
  const [downloadOaPdfs, setDownloadOaPdfs] = useState(true);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Step 2: Synthesize
  const [synthesis, setSynthesis] = useState<AutopilotSynthesisResponse | null>(null);

  // Step 3: IMRaD Draft
  const [draftTitle, setDraftTitle] = useState("");
  const [studyDesign, setStudyDesign] = useState("");
  const [empiricalNotes, setEmpiricalNotes] = useState("");
  const [citationStyle, setCitationStyle] = useState<CitationStyle>("apa7");
  const [draftResult, setDraftResult] = useState<AutopilotDraftResponse | null>(null);

  // Step 4: Journals & Reviewer #2
  const [preferOa, setPreferOa] = useState(true);
  const [journals, setJournals] = useState<JournalRecommendation[]>([]);
  const [selectedJournal, setSelectedJournal] = useState("");
  const [reviewResult, setReviewResult] = useState<PreReviewResponse | null>(null);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.getProjects(),
  });
  const projects = Array.isArray(projectsQuery.data) ? projectsQuery.data : [];

  const harvestMutation = useMutation({
    mutationFn: () =>
      apiClient.harvestLiterature({
        topic: topic.trim(),
        year_from: yearFrom ? Number(yearFrom) || null : null,
        sources,
        max_results_per_source: 6,
        open_access_only: oaOnly,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setImportNotice(null);
      setCandidates(res.candidates);
      setHarvestStats({ total: res.total_found, unique: res.deduplicated_count });
      setHarvestWarnings(res.warnings ?? []);
      setSelectedIds(
        new Set(
          res.candidates
            .filter((c) => c.prisma_decision !== "excluded")
            .map((c) => c.candidate_id),
        ),
      );
      if (!draftTitle.trim() && topic.trim()) {
        setDraftTitle(topic.trim());
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const chosen = candidates.filter((c) => selectedIds.has(c.candidate_id));
      return apiClient.importHarvestedPapers({
        candidates: chosen,
        project_id: newProjectName.trim() ? null : activeProjectId,
        new_project_name: newProjectName.trim() || null,
        download_oa_pdfs: downloadOaPdfs,
        max_pdf_downloads: 5,
      });
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setImportNotice(
        t("autopilot.importSuccess", {
          refs: res.references_saved,
          pdfs: res.pdfs_enqueued,
        }),
      );
      if (res.project_id) {
        setActiveProjectId(res.project_id);
      }
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["papers"] });
      void queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const synthesizeMutation = useMutation({
    mutationFn: () =>
      apiClient.synthesizeProject({
        project_id: activeProjectId,
        topic: topic.trim() || null,
        use_llm: true,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setSynthesis(res);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const draftMutation = useMutation({
    mutationFn: () =>
      apiClient.generateImradDraft({
        title: (draftTitle || topic || "Research Manuscript").trim(),
        project_id: activeProjectId,
        research_question: topic.trim(),
        study_design: studyDesign.trim(),
        empirical_findings_notes: empiricalNotes.trim(),
        citation_style: citationStyle,
        save_as_draft: true,
        use_llm: true,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setDraftResult(res);
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const journalMutation = useMutation({
    mutationFn: () =>
      apiClient.matchJournals({
        topic: (topic || draftTitle).trim(),
        abstract: synthesis?.executive_summary ?? "",
        prefer_open_access: preferOa,
        limit: 8,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setJournals(res.journals);
      if (res.journals.length > 0 && !selectedJournal) {
        setSelectedJournal(res.journals[0].name);
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const reviewMutation = useMutation({
    mutationFn: () =>
      apiClient.runPreSubmissionReview({
        draft_id: draftResult?.draft_id ?? null,
        title: draftResult?.title || draftTitle || topic,
        content_markdown: draftResult?.content_markdown || "",
        target_journal: selectedJournal,
        use_llm: true,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setReviewResult(res);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : String(err));
    },
  });

  const toggleSource = (id: HarvestSource) => {
    setSources((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id],
    );
  };

  const toggleCandidate = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedFlag(true);
    setTimeout(() => setCopiedFlag(false), 1800);
  };

  const steps: Array<{ id: StepId; label: string }> = [
    { id: 1, label: t("autopilot.step.harvest") },
    { id: 2, label: t("autopilot.step.synthesize") },
    { id: 3, label: t("autopilot.step.draft") },
    { id: 4, label: t("autopilot.step.review") },
    { id: 5, label: t("autopilot.step.publish") },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#faf7f2] p-5 text-[#231d16]">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-[#dfd4c1] bg-white/95 p-5 shadow-2xs">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#935711]" />
              <h1 className="text-lg font-semibold">{t("autopilot.title")}</h1>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#6b5d4d]">{t("autopilot.subtitle")}</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("autopilot.ethicsBadge")}
          </span>
        </div>

        {/* 5-Step Stepper */}
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#dfd4c1] bg-[#f3ede2] p-1.5">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition ${
                step === s.id
                  ? "bg-white font-semibold text-[#935711] shadow-xs"
                  : "text-[#5f5242] hover:bg-[#e8dfd0]"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* STEP 1: HARVEST & PRISMA */}
        {step === 1 && (
          <section className="space-y-4 rounded-2xl border border-[#dfd4c1] bg-white/95 p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-[#4f4234]">{t("autopilot.topicLabel")}</span>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder={t("autopilot.topicPlaceholder")}
                  className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs focus:border-[#935711] focus:outline-none"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#4f4234]">{t("autopilot.yearFrom")}</span>
                <input
                  type="number"
                  value={yearFrom}
                  onChange={(e) => setYearFrom(e.target.value)}
                  className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
                />
              </label>
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={oaOnly}
                    onChange={(e) => setOaOnly(e.target.checked)}
                  />
                  <span>{t("autopilot.oaOnly")}</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ALL_SOURCES.map((src) => {
                const active = sources.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => toggleSource(src.id)}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-[#935711] bg-[#935711] text-white"
                        : "border-[#d6c9b4] bg-[#faf7f2] text-[#5f5242]"
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={harvestMutation.isPending || !topic.trim()}
                onClick={() => harvestMutation.mutate()}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                {harvestMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                {harvestMutation.isPending ? t("autopilot.harvesting") : t("autopilot.harvestBtn")}
              </button>
            </div>

            {harvestWarnings.length > 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {harvestWarnings.join(" · ")}
              </p>
            )}

            {harvestStats && (
              <div className="space-y-3 border-t border-[#eae0cf] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#4f4234]">
                    {t("autopilot.harvestSummary", {
                      total: harvestStats.total,
                      unique: harvestStats.unique,
                    })}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder={t("autopilot.newProjectPlaceholder")}
                      className="rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-2.5 py-1.5 text-xs"
                    />
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={downloadOaPdfs}
                        onChange={(e) => setDownloadOaPdfs(e.target.checked)}
                      />
                      <span>{t("autopilot.downloadOaPdfs")}</span>
                    </label>
                    <button
                      type="button"
                      disabled={importMutation.isPending || selectedIds.size === 0}
                      onClick={() => importMutation.mutate()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2e6f5b] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#235747] disabled:opacity-50"
                    >
                      {importMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {importMutation.isPending
                        ? t("autopilot.importing")
                        : t("autopilot.importBtn", { count: selectedIds.size })}
                    </button>
                  </div>
                </div>

                {importNotice && (
                  <p className="text-xs font-medium text-emerald-700">{importNotice}</p>
                )}

                <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {candidates.map((c) => {
                    const checked = selectedIds.has(c.candidate_id);
                    const badgeCls =
                      c.prisma_decision === "included"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : c.prisma_decision === "maybe"
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-rose-200 bg-rose-50 text-rose-800";
                    return (
                      <label
                        key={c.candidate_id}
                        className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-3 hover:bg-[#f4eee3]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCandidate(c.candidate_id)}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-[#231d16]">{c.title}</span>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase ${badgeCls}`}>
                              {c.prisma_decision} · {c.relevance_score}
                            </span>
                            {c.oa_pdf_url && (
                              <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-800">
                                OA PDF
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#6b5d4d]">
                            {[c.authors.slice(0, 3).join(", "), c.year, c.venue, c.source, `${c.citation_count} cites`]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          <p className="text-[11px] text-[#7a6b59]">{c.prisma_rationale}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-[#f4eee4] px-3.5 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#eae0cf]"
                  >
                    <span>{t("autopilot.nextStep")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* STEP 2: SYNTHESIS & HYPOTHESES */}
        {step === 2 && (
          <section className="space-y-4 rounded-2xl border border-[#dfd4c1] bg-white/95 p-5">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={activeProjectId ?? ""}
                onChange={(e) => setActiveProjectId(e.target.value || null)}
                className="rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              >
                <option value="">All Workspace Papers</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={synthesizeMutation.isPending}
                onClick={() => synthesizeMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                {synthesizeMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="h-3.5 w-3.5" />
                )}
                {synthesizeMutation.isPending
                  ? t("autopilot.synthesizing")
                  : t("autopilot.synthesizeBtn")}
              </button>
            </div>

            {synthesis && (
              <div className="space-y-4">
                <p className="rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-3.5 text-xs leading-relaxed">
                  {synthesis.executive_summary}
                </p>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 text-center text-xs">
                  {[
                    ["Papers", synthesis.paper_count],
                    ["Refs", synthesis.reference_count],
                    ["Claims", synthesis.claim_count],
                    ["Scales", synthesis.scale_count],
                    ["Gaps", synthesis.gap_count],
                    ["Conflicts", synthesis.contradiction_count],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="rounded-lg border border-[#e3d8c6] bg-[#faf7f2] p-2">
                      <div className="font-mono text-base font-bold text-[#935711]">{val}</div>
                      <div className="text-[10px] text-[#6b5d4d]">{label}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-2 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-3.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                      {t("autopilot.hypothesesTitle")}
                    </h3>
                    {synthesis.hypotheses.map((h) => (
                      <div key={h.id} className="rounded-lg border border-[#e8decb] bg-white p-2.5 text-xs">
                        <p className="font-semibold text-[#231d16]">
                          {h.id}: {h.statement}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#6b5d4d]">{h.rationale}</p>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-3.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                      {t("autopilot.gapsTitle")}
                    </h3>
                    {synthesis.top_gaps.length > 0 ? (
                      synthesis.top_gaps.map((g, i) => (
                        <div key={i} className="rounded-lg border border-[#e8decb] bg-white p-2.5 text-xs">
                          <p className="font-semibold">
                            {g.source_label} ↔ {g.target_label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#6b5d4d]">{g.rationale}</p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-[#6b5d4d]">—</p>
                    )}

                    {synthesis.recommended_scales.length > 0 && (
                      <>
                        <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                          {t("autopilot.scalesTitle")}
                        </h3>
                        <ul className="space-y-1 text-xs">
                          {synthesis.recommended_scales.map((sc, i) => (
                            <li key={i} className="flex justify-between rounded bg-white px-2 py-1 border border-[#e8decb]">
                              <span>{sc.name}</span>
                              <span className="font-mono text-[11px] text-[#6b5d4d]">
                                {sc.cronbach_alpha !== null ? `α=${sc.cronbach_alpha}` : "—"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-[#f4eee4] px-3.5 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#eae0cf]"
                  >
                    <span>{t("autopilot.nextStep")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* STEP 3: GROUNDED IMRAD DRAFT */}
        {step === 3 && (
          <section className="space-y-4 rounded-2xl border border-[#dfd4c1] bg-white/95 p-5">
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              {t("autopilot.ethicsDraftNote")}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-[#4f4234]">{t("autopilot.draftTitleLabel")}</span>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder={t("autopilot.draftTitlePlaceholder")}
                  className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#4f4234]">Citation Style</span>
                <select
                  value={citationStyle}
                  onChange={(e) => setCitationStyle(e.target.value as CitationStyle)}
                  className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
                >
                  <option value="apa7">APA 7</option>
                  <option value="ieee">IEEE</option>
                  <option value="chicago">Chicago</option>
                  <option value="mla">MLA</option>
                  <option value="vancouver">Vancouver</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("autopilot.studyDesignLabel")}</span>
              <textarea
                rows={2}
                value={studyDesign}
                onChange={(e) => setStudyDesign(e.target.value)}
                placeholder={t("autopilot.studyDesignPlaceholder")}
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#4f4234]">{t("autopilot.empiricalNotesLabel")}</span>
              <textarea
                rows={3}
                value={empiricalNotes}
                onChange={(e) => setEmpiricalNotes(e.target.value)}
                placeholder={t("autopilot.empiricalNotesPlaceholder")}
                className="w-full rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={draftMutation.isPending}
                onClick={() => draftMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                {draftMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
                {draftMutation.isPending
                  ? t("autopilot.generatingDraft")
                  : t("autopilot.generateDraftBtn")}
              </button>
              {draftResult?.draft_id && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDraftId(draftResult.draft_id!);
                    setActiveTab("draft");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2e6f5b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#235747]"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {t("autopilot.openInDraftsBtn")}
                </button>
              )}
            </div>

            {draftResult && (
              <div className="space-y-3 border-t border-[#eae0cf] pt-3">
                <p className="text-xs font-medium text-emerald-700">
                  {t("autopilot.draftGenerated", {
                    words: draftResult.word_count,
                    verified: draftResult.verified_citations.length,
                    stripped: draftResult.stripped_hallucinated_citations.length,
                  })}
                </p>
                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-3 font-mono text-[11px] leading-relaxed">
                  {draftResult.content_markdown}
                </pre>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-[#f4eee4] px-3.5 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#eae0cf]"
                  >
                    <span>{t("autopilot.nextStep")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* STEP 4: JOURNALS & REVIEWER #2 */}
        {step === 4 && (
          <section className="space-y-4 rounded-2xl border border-[#dfd4c1] bg-white/95 p-5">
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t("autopilot.topicPlaceholder")}
                className="min-w-[220px] flex-1 rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={preferOa}
                  onChange={(e) => setPreferOa(e.target.checked)}
                />
                <span>{t("autopilot.preferOa")}</span>
              </label>
              <button
                type="button"
                disabled={journalMutation.isPending || !(topic || draftTitle).trim()}
                onClick={() => journalMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7a460c] disabled:opacity-50"
              >
                {journalMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                {journalMutation.isPending
                  ? t("autopilot.matchingJournals")
                  : t("autopilot.matchJournalsBtn")}
              </button>
            </div>

            {journals.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {journals.map((j) => (
                  <button
                    key={j.source_id}
                    type="button"
                    onClick={() => setSelectedJournal(j.name)}
                    className={`rounded-xl border p-3 text-left text-xs transition ${
                      selectedJournal === j.name
                        ? "border-[#935711] bg-[#f7efe2]"
                        : "border-[#e3d8c6] bg-[#faf7f2] hover:bg-[#f2eadc]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#231d16]">{j.name}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#935711]">
                        {j.match_score}%
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#6b5d4d]">
                      {[j.publisher, j.issn ? `ISSN ${j.issn}` : null, j.apc_usd !== null ? `APC $${j.apc_usd}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {j.is_diamond_oa && (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                          {t("autopilot.diamondOa")}
                        </span>
                      )}
                      {j.two_yr_mean_citedness !== null && (
                        <span className="rounded-full border border-[#dfd4c1] bg-white px-2 py-0.5 text-[10px]">
                          2yr cites: {j.two_yr_mean_citedness.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 border-t border-[#eae0cf] pt-3">
              <input
                type="text"
                value={selectedJournal}
                onChange={(e) => setSelectedJournal(e.target.value)}
                placeholder="Target Journal Name"
                className="min-w-[200px] flex-1 rounded-lg border border-[#d6c9b4] bg-[#faf7f2] px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={reviewMutation.isPending || !draftResult?.content_markdown}
                onClick={() => reviewMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2e6f5b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#235747] disabled:opacity-50"
              >
                {reviewMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="h-3.5 w-3.5" />
                )}
                {reviewMutation.isPending
                  ? t("autopilot.runningReview")
                  : t("autopilot.runReviewBtn")}
              </button>
            </div>

            {reviewResult && (
              <div className="space-y-4">
                <div className="flex items-center gap-4 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
                  <div className="text-center">
                    <div className="font-mono text-2xl font-bold text-[#935711]">
                      {reviewResult.readiness_score}
                    </div>
                    <div className="text-[10px] uppercase text-[#6b5d4d]">
                      {t("autopilot.readinessScore")}
                    </div>
                  </div>
                  <div className="flex-1 space-y-1 text-xs">
                    <p>
                      <strong>{reviewResult.word_count}</strong> words ·{" "}
                      {reviewResult.sections_present.length}/7 IMRaD sections ·{" "}
                      {reviewResult.valid_citations.length} valid citations
                    </p>
                    {reviewResult.sections_missing.length > 0 && (
                      <p className="text-rose-700">
                        Missing: {reviewResult.sections_missing.join(", ")}
                      </p>
                    )}
                  </div>
                </div>

                {(reviewResult.major_issues.length > 0 || reviewResult.minor_issues.length > 0) && (
                  <div className="space-y-1.5 text-xs">
                    {[...reviewResult.major_issues, ...reviewResult.minor_issues].map((iss, idx) => (
                      <div
                        key={idx}
                        className={`rounded-lg border px-3 py-2 ${
                          iss.severity === "major"
                            ? "border-rose-200 bg-rose-50 text-rose-950"
                            : "border-amber-200 bg-amber-50 text-amber-950"
                        }`}
                      >
                        <strong className="uppercase text-[10px]">
                          {iss.severity} · {iss.category}:
                        </strong>{" "}
                        {iss.message} — <span className="opacity-80">{iss.recommendation}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 rounded-xl border border-[#e3d8c6] bg-[#faf7f2] p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                      {t("autopilot.coverLetterTitle")}
                    </h3>
                    <button
                      type="button"
                      onClick={() => copyText(reviewResult.cover_letter)}
                      className="inline-flex items-center gap-1 rounded border border-[#d6c9b4] bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-[#f2ebe0]"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedFlag ? t("autopilot.copied") : t("autopilot.copyBtn")}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#2a2219]">
                    {reviewResult.cover_letter}
                  </pre>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(5)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-[#f4eee4] px-3.5 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#eae0cf]"
                  >
                    <span>{t("autopilot.nextStep")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* STEP 5: PUBLISH HANDOFF */}
        {step === 5 && (
          <section className="space-y-4 rounded-2xl border border-[#dfd4c1] bg-white/95 p-6 text-center">
            <Globe className="mx-auto h-10 w-10 text-[#935711]" />
            <h2 className="text-base font-semibold">{t("autopilot.publishTitle")}</h2>
            <p className="mx-auto max-w-xl text-xs leading-relaxed text-[#6b5d4d]">
              {t("autopilot.publishDesc")}
            </p>
            <button
              type="button"
              onClick={() => setActiveTab("publishing")}
              className="inline-flex items-center gap-2 rounded-xl bg-[#935711] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#7a460c]"
            >
              <Globe className="h-4 w-4" />
              {t("autopilot.goToPublishBtn")}
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
