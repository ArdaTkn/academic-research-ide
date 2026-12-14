import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileUp,
  FolderKanban,
  FolderPlus,
  FolderSearch,
  GitMerge,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { subscribeToJob } from "@/api/sse";
import { useI18n, type TranslationKey } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { IngestionJob, IngestionStatus, ScreeningStatus } from "@/types/contracts";
import { isTauriDesktop, pickNativePdfPaths } from "@/utils/nativeDialog";

const SCREENING_STYLE: Record<ScreeningStatus, string> = {
  unscreened: "border-slate-200 bg-slate-50 text-slate-600",
  included: "border-emerald-300 bg-emerald-50 text-emerald-800",
  maybe: "border-amber-300 bg-amber-50 text-amber-800",
  excluded: "border-rose-300 bg-rose-50 text-rose-800",
};

const STATUS_STYLE: Record<IngestionStatus, { key: TranslationKey; cls: string }> = {
  completed: { key: "sidebar.status.completed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  processing: { key: "sidebar.status.processing", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  pending: { key: "sidebar.status.pending", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  partial: { key: "sidebar.status.partial", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  failed: { key: "sidebar.status.failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

const JOB_LABEL_KEYS: Record<IngestionJob["status"], TranslationKey> = {
  queued: "sidebar.job.queued",
  extracting_text: "sidebar.job.extracting_text",
  parsing_llm: "sidebar.job.parsing_llm",
  indexing_vectors: "sidebar.job.indexing_vectors",
  completed: "sidebar.job.completed",
  failed: "sidebar.job.failed",
};

function parseJobError(errorDetail: string | null, fallbackMessage: string): string {
  if (!errorDetail) return fallbackMessage;
  try {
    const parsed = JSON.parse(errorDetail) as { error_code?: string; message?: string };
    if (parsed.error_code && parsed.message) {
      return `${parsed.error_code}: ${parsed.message}`;
    }
    return parsed.message ?? errorDetail;
  } catch {
    return errorDetail;
  }
}

export function IngestionSidebar() {
  const { t, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const isCollapsed = useWorkspaceStore((s) => s.isSidebarCollapsed);
  const isZenMode = useWorkspaceStore((s) => s.isZenMode);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const selectedPaperId = useWorkspaceStore((s) => s.selectedPaperId);
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const activeJobs = useWorkspaceStore((s) => s.activeJobs);
  const upsertJob = useWorkspaceStore((s) => s.upsertJob);
  const dismissJob = useWorkspaceStore((s) => s.dismissJob);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const screeningFilter = useWorkspaceStore((s) => s.screeningFilter);
  const setScreeningFilter = useWorkspaceStore((s) => s.setScreeningFilter);
  const setProjectModalOpen = useWorkspaceStore((s) => s.setProjectModalOpen);
  const setPrismaModalOpen = useWorkspaceStore((s) => s.setPrismaModalOpen);
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [paperSearch, setPaperSearch] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [showPathInput, setShowPathInput] = useState(false);
  const [localPathText, setLocalPathText] = useState("");
  const [showDoiInput, setShowDoiInput] = useState(false);
  const [doiText, setDoiText] = useState("");
  const [doiNotice, setDoiNotice] = useState<string | null>(null);
  const [editingNotePaperId, setEditingNotePaperId] = useState<string | null>(null);
  const [screeningNoteText, setScreeningNoteText] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeletePaperId, setConfirmDeletePaperId] = useState<string | null>(null);
  const [draggingPaperId, setDraggingPaperId] = useState<string | null>(null);
  const [dropTargetProjectId, setDropTargetProjectId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subscriptionsRef = useRef<Record<string, () => void>>({});
  const lastWatchEnqueuedRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      Object.values(subscriptionsRef.current).forEach((unsub) => unsub());
      subscriptionsRef.current = {};
    };
  }, []);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.getProjects(),
  });
  const projects = Array.isArray(projectsQuery.data) ? projectsQuery.data : [];

  // Sıfırlama: kalıcı aktif proje artık mevcut değilse tam havuza dön
  useEffect(() => {
    if (
      activeProjectId &&
      Array.isArray(projectsQuery.data) &&
      !projectsQuery.data.some((pr) => pr.id === activeProjectId)
    ) {
      setActiveProjectId(null);
    }
  }, [activeProjectId, projectsQuery.data, setActiveProjectId]);

  const papersQuery = useQuery({
    queryKey: [
      "papers",
      paperSearch,
      activeProjectId,
      activeProjectId ? screeningFilter : "all",
    ],
    queryFn: () =>
      apiClient.getPapers({
        search: paperSearch || undefined,
        project_id: activeProjectId ?? undefined,
        screening_status:
          activeProjectId && screeningFilter !== "all" ? screeningFilter : undefined,
        limit: 100,
      }),
  });

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    staleTime: 60_000,
  });

  const watchScanMutation = useMutation({
    mutationFn: () => apiClient.scanWatchFolder({ project_id: activeProjectId }),
    onSuccess: (res) => {
      trackJobs(res.jobs);
      setDoiNotice(
        t("settings.watchFolderScanResult", {
          scanned: res.scanned_files,
          enqueued: res.enqueued_count,
          skipped: res.skipped_existing_count,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["papers"] });
    },
    onError: (err) => {
      setUploadError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("sidebar.uploadStartFailed"),
      );
    },
  });

  const invalidateWorkspaceData = () => {
    void queryClient.invalidateQueries({ queryKey: ["papers"] });
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix-methods"] });
    void queryClient.invalidateQueries({ queryKey: ["graph"] });
    void queryClient.invalidateQueries({ queryKey: ["neural-map"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-analytics"] });
    void queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
    void queryClient.invalidateQueries({ queryKey: ["project-prisma"] });
  };

  const watchStatusQuery = useQuery({
    queryKey: ["watch-status"],
    queryFn: () => apiClient.getWatchFolderStatus(),
    enabled: Boolean(configQuery.data?.watch_folder_enabled),
    refetchInterval: configQuery.data?.watch_folder_enabled ? 15_000 : false,
  });

  useEffect(() => {
    const count = watchStatusQuery.data?.total_enqueued_count ?? 0;
    if (count > lastWatchEnqueuedRef.current) {
      lastWatchEnqueuedRef.current = count;
      invalidateWorkspaceData();
    }
  }, [watchStatusQuery.data?.total_enqueued_count]);

  const trackJobs = (jobs: IngestionJob[]) => {
    for (const job of jobs) {
      upsertJob(job);
      if (subscriptionsRef.current[job.id]) {
        subscriptionsRef.current[job.id]();
      }
      subscriptionsRef.current[job.id] = subscribeToJob(job.id, {
        onUpdate: (updated) => {
          upsertJob(updated);
        },
        onComplete: (done) => {
          upsertJob(done);
          delete subscriptionsRef.current[job.id];
          invalidateWorkspaceData();
        },
        onError: (err) => {
          setUploadError(err.message);
          delete subscriptionsRef.current[job.id];
        },
      });
    }
  };

  const uploadMutation = useMutation({
    mutationFn: (files: File[]) => apiClient.ingestFiles(files, activeProjectId),
    onSuccess: (jobs) => {
      setUploadError(null);
      trackJobs(jobs);
    },
    onError: (err) => {
      setUploadError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("sidebar.uploadStartFailed")
      );
    },
  });

  const pathMutation = useMutation({
    mutationFn: (paths: string[]) => apiClient.ingestPaths(paths, activeProjectId),
    onSuccess: (jobs) => {
      setUploadError(null);
      setLocalPathText("");
      setShowPathInput(false);
      trackJobs(jobs);
    },
    onError: (err) => {
      setUploadError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("sidebar.pathIngestFailed")
      );
    },
  });

  const doiMutation = useMutation({
    mutationFn: (doi: string) => apiClient.lookupDoiReference(doi),
    onSuccess: (res) => {
      setUploadError(null);
      setDoiText("");
      setShowDoiInput(false);
      setDoiNotice(
        res.already_existed
          ? t("doi.exists", { key: res.reference.citation_key, title: res.reference.title })
          : t("doi.saved", {
              key: res.reference.citation_key,
              source: res.source === "crossref" ? "CrossRef" : "OpenAlex",
              title: res.reference.title,
            }),
      );
      void queryClient.invalidateQueries({ queryKey: ["references"] });
      void queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
    },
    onError: (err) => {
      setUploadError(
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("sidebar.loadFailed"),
      );
    },
  });

  const screeningMutation = useMutation({
    mutationFn: ({
      paperId,
      status,
      note,
    }: {
      paperId: string;
      status: ScreeningStatus;
      note?: string | null;
    }) =>
      apiClient.updatePaperScreening(activeProjectId!, paperId, {
        screening_status: status,
        screening_note: note ?? null,
      }),
    onSuccess: () => {
      setEditingNotePaperId(null);
      setScreeningNoteText("");
      invalidateWorkspaceData();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (paperId: string) => apiClient.deletePaper(paperId),
    onSuccess: (_res, paperId) => {
      if (selectedPaperId === paperId) {
        focusPaperDetail(null);
      }
      invalidateWorkspaceData();
    },
  });

  const reprocessMutation = useMutation({
    mutationFn: (paperId: string) => apiClient.reprocessPaper(paperId),
    onSuccess: (job) => trackJobs([job]),
  });

  const scannedRetryMutation = useMutation({
    mutationFn: (filePath: string) => apiClient.ingestPaths([filePath], activeProjectId, true),
    onSuccess: (jobs) => trackJobs(jobs),
  });

  const assignProjectMutation = useMutation({
    mutationFn: ({ projectId, paperId }: { projectId: string; paperId: string }) =>
      apiClient.addPaperToProject(projectId, paperId),
    onSuccess: (_res, vars) => {
      invalidateWorkspaceData();
      const proj = projects.find((p) => p.id === vars.projectId);
      pushToast("success", t("sidebar.assignedToProject", { project: proj?.name ?? "" }));
    },
  });

  const switchToLibraryMutation = useMutation({
    mutationFn: async (paperId: string | null) => {
      await apiClient.patchConfig({ ai_mode: "library_only", embedding_provider: "local_hash" });
      await queryClient.invalidateQueries({ queryKey: ["config"] });
      if (paperId) {
        return apiClient.reprocessPaper(paperId);
      }
      return null;
    },
    onSuccess: (job) => {
      pushToast("info", t("sidebar.libraryModeActive"));
      if (job) {
        trackJobs([job]);
      }
    },
  });

  if (isCollapsed || isZenMode) {
    return null;
  }

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const pdfs = Array.from(fileList).filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length === 0) {
      setUploadError(t("sidebar.onlyPdfError"));
      return;
    }
    uploadMutation.mutate(pdfs);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFilesSelected(e.dataTransfer.files);
  };

  const handleSubmitPaths = () => {
    const paths = localPathText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (paths.length === 0) return;
    pathMutation.mutate(paths);
  };

  const jobsList = Object.values(activeJobs).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const papers = papersQuery.data?.items ?? [];

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="flex min-w-[210px] max-w-[26vw] shrink-0 flex-col border-r border-slate-200 bg-white"
    >
      {/* Proje / Çalışma Alanı Seçici */}
      <div className="border-b border-slate-200 bg-slate-50/80 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {t("projects.workspaceLabel")}
          </span>
          <div className="flex items-center gap-1">
            {activeProjectId && (
              <button
                type="button"
                onClick={() => setPrismaModalOpen(true)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 hover:bg-indigo-100"
              >
                <GitMerge className="h-3 w-3" />
                <span>{t("prisma.button")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setProjectModalOpen(true)}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <FolderKanban className="h-3 w-3 text-indigo-600" />
              <span>{t("projects.manage")}</span>
            </button>
          </div>
        </div>
        <select
          aria-label={t("projects.workspaceLabel")}
          value={activeProjectId ?? ""}
          onChange={(e) => setActiveProjectId(e.target.value || null)}
          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
        >
          <option value="">{t("projects.allPapers")}</option>
          {projects.map((proj) => (
            <option key={proj.id} value={proj.id}>
              {proj.name} ({proj.paper_count})
            </option>
          ))}
        </select>

        {draggingPaperId && projects.length > 0 && (
          <div className="mt-2 rounded-lg border border-dashed border-amber-300 bg-amber-50/80 p-1.5">
            <div className="mb-1 text-[10px] font-medium text-amber-900">
              {t("sidebar.dropToAssignProject")}
            </div>
            <div className="flex flex-wrap gap-1">
              {projects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropTargetProjectId(proj.id);
                  }}
                  onDragLeave={() => setDropTargetProjectId(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedPaperId = e.dataTransfer?.getData("text/x-paper-id") || draggingPaperId;
                    setDraggingPaperId(null);
                    setDropTargetProjectId(null);
                    if (droppedPaperId) {
                      assignProjectMutation.mutate({ projectId: proj.id, paperId: droppedPaperId });
                    }
                  }}
                  className={`rounded border px-2 py-0.5 text-[10px] font-medium transition ${
                    dropTargetProjectId === proj.id
                      ? "border-amber-600 bg-amber-200 text-amber-950"
                      : "border-amber-200 bg-white text-amber-900 hover:bg-amber-100"
                  }`}
                >
                  {proj.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="border-b border-slate-200 px-3 py-2.5">
        <div className="mb-2 flex items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">{t("sidebar.title")}</h2>
            {configQuery.data?.ai_mode === "library_only" && (
              <span
                className="inline-flex items-center gap-1 truncate rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800"
                title={t("sidebar.libraryModeActive")}
              >
                <BookOpen className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{t("sidebar.libraryModeActive")}</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {configQuery.data?.watch_folder_enabled && configQuery.data?.watch_folder_path && (
              <button
                type="button"
                disabled={watchScanMutation.isPending}
                onClick={() => watchScanMutation.mutate()}
                title={
                  watchStatusQuery.data?.running
                    ? `${t("sidebar.scanWatchFolder")} · ${t("sidebar.autoWatchActive", { sec: watchStatusQuery.data.interval_sec })}`
                    : t("sidebar.scanWatchFolder")
                }
                className="relative inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
              >
                {watchScanMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderSearch className="h-3.5 w-3.5" />
                )}
                {watchStatusQuery.data?.running && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowDoiInput((v) => !v);
                setShowPathInput(false);
              }}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
              title={t("doi.tooltip")}
            >
              <Globe className="h-3.5 w-3.5 text-indigo-600" />
              <span>{t("doi.button")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowPathInput((v) => !v);
                setShowDoiInput(false);
              }}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
              title={t("sidebar.addByPathTooltip")}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>{t("sidebar.addByPath")}</span>
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => {
            if (isTauriDesktop()) {
              void pickNativePdfPaths(t("sidebar.browsePdfsTooltip")).then((picked) => {
                if (picked !== null) {
                  if (picked.length > 0) {
                    pathMutation.mutate(picked);
                  }
                  return;
                }
                fileInputRef.current?.click();
              });
              return;
            }
            fileInputRef.current?.click();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              if (isTauriDesktop()) {
                void pickNativePdfPaths(t("sidebar.browsePdfsTooltip")).then((picked) => {
                  if (picked !== null) {
                    if (picked.length > 0) pathMutation.mutate(picked);
                    return;
                  }
                  fileInputRef.current?.click();
                });
                return;
              }
              fileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border-2 border-dashed px-3 py-2 text-left transition ${
            isDragging
              ? "border-indigo-500 bg-indigo-50/70 text-indigo-700"
              : "border-slate-200 bg-slate-50/70 text-slate-600 hover:border-indigo-300 hover:bg-slate-50"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = "";
            }}
          />
          {uploadMutation.isPending ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
          ) : (
            <FileUp className="h-4 w-4 shrink-0 text-indigo-600" />
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-slate-800">{t("sidebar.dropTitle")}</div>
            <div className="truncate text-[10px] text-slate-500">{t("sidebar.dropSubtitle")}</div>
          </div>
        </div>

        {showPathInput && (
          <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <textarea
              rows={2}
              value={localPathText}
              onChange={(e) => setLocalPathText(e.target.value)}
              placeholder={t("sidebar.pathPlaceholder")}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowPathInput(false)}
                className="rounded px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={handleSubmitPaths}
                disabled={pathMutation.isPending}
                className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {t("sidebar.start")}
              </button>
            </div>
          </div>
        )}

        {showDoiInput && (
          <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <input
              type="text"
              value={doiText}
              onChange={(e) => setDoiText(e.target.value)}
              placeholder={t("doi.placeholder")}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowDoiInput(false)}
                className="rounded px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => doiText.trim() && doiMutation.mutate(doiText.trim())}
                disabled={doiMutation.isPending || !doiText.trim()}
                className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {doiMutation.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>{t("doi.lookup")}</span>
              </button>
            </div>
          </div>
        )}

        {doiNotice && (
          <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[11px] text-emerald-800">
            <span>{doiNotice}</span>
            <button type="button" onClick={() => setDoiNotice(null)} className="shrink-0 text-emerald-600">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {uploadError && (
          <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-800">
            <span>{uploadError}</span>
            <button type="button" onClick={() => setUploadError(null)} className="shrink-0 text-rose-500">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {jobsList.length > 0 && (
        <div className="max-h-48 space-y-2 overflow-y-auto border-b border-slate-200 bg-slate-50/70 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {t("sidebar.liveStream", { count: jobsList.length })}
          </div>
          {jobsList.map((job) => {
            const fileName = job.file_path.split(/[/\\]/).pop() ?? job.file_path;
            const isFailed = job.status === "failed";
            const isDone = job.status === "completed";
            return (
              <div key={job.id} className="rounded-lg border border-slate-200 bg-white p-2 text-xs shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-slate-800" title={job.file_path}>
                    {fileName}
                  </span>
                  <button
                    type="button"
                    onClick={() => dismissJob(job.id)}
                    className="shrink-0 text-slate-400 hover:text-slate-600"
                    title={t("sidebar.dismissNotice")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 text-slate-600">
                    {isDone ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    ) : isFailed ? (
                      <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                    ) : (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                    )}
                    {t(JOB_LABEL_KEYS[job.status])}
                  </span>
                  <span className="tabular-nums text-slate-500">{job.progress_percent}%</span>
                </div>

                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full transition-all ${
                      isFailed ? "bg-rose-500" : isDone ? "bg-emerald-500" : "bg-indigo-600"
                    }`}
                    style={{ width: `${job.progress_percent}%` }}
                  />
                </div>

                {isFailed && job.error_detail && (
                  <div className="mt-1.5 space-y-1.5">
                    <p className="text-[11px] leading-snug text-rose-700">
                      {parseJobError(job.error_detail, t("sidebar.jobDefaultError"))}
                    </p>
                    {(job.error_detail.includes("LLM_SERVICE_UNAVAILABLE") ||
                      job.error_detail.includes("LLM_PROVIDER_ERROR")) && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-2 text-[11px] text-amber-900">
                        <p className="leading-snug">{t("sidebar.llmErrorFriendly")}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setOnboardingOpen(true)}
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                          >
                            <Wand2 className="h-2.5 w-2.5" />
                            {t("sidebar.openWizardAction")}
                          </button>
                          <button
                            type="button"
                            disabled={switchToLibraryMutation.isPending}
                            onClick={() => {
                              dismissJob(job.id);
                              switchToLibraryMutation.mutate(job.paper_id ?? null);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-950 hover:bg-amber-200 disabled:opacity-50"
                          >
                            <BookOpen className="h-2.5 w-2.5" />
                            {t("sidebar.switchLibraryAction")}
                          </button>
                        </div>
                      </div>
                    )}
                    {job.error_detail.includes("PDF_NO_TEXT_SCANNED") && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-2 text-[11px] text-amber-900">
                        <p className="leading-snug">{t("sidebar.scannedErrorFriendly")}</p>
                        <div className="mt-1.5">
                          <button
                            type="button"
                            disabled={scannedRetryMutation.isPending}
                            onClick={() => {
                              dismissJob(job.id);
                              scannedRetryMutation.mutate(job.file_path);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-950 hover:bg-amber-200 disabled:opacity-50"
                          >
                            <BookOpen className="h-2.5 w-2.5" />
                            {t("sidebar.saveScannedAction")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="border-b border-slate-200 px-3.5 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={paperSearch}
            onChange={(e) => setPaperSearch(e.target.value)}
            placeholder={t("sidebar.searchPlaceholder")}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
        </div>
        {activeProjectId && (
          <div className="mt-2 flex flex-wrap gap-1">
            {(["all", "unscreened", "included", "maybe", "excluded"] as const).map((st) => {
              const active = screeningFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setScreeningFilter(st)}
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                    active
                      ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {t(`prisma.filter.${st}`)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {papersQuery.isLoading ? (
          <div className="flex items-center justify-center py-8 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("sidebar.loadingPapers")}
          </div>
        ) : papersQuery.isError ? (
          <div className="m-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            {papersQuery.error instanceof ApiClientError
              ? `${papersQuery.error.error_code}: ${papersQuery.error.message}`
              : t("sidebar.loadFailed")}
          </div>
        ) : papers.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-500">
            {t("sidebar.emptyPool")}
          </div>
        ) : (
          <ul className="space-y-2.5">
            {papers.map((paper) => {
              const badge = STATUS_STYLE[paper.ingestion_status];
              const isSelected = selectedPaperId === paper.id;
              return (
                <li
                  key={paper.id}
                  draggable
                  onDragStart={(e) => {
                    setDraggingPaperId(paper.id);
                    try {
                      e.dataTransfer?.setData("text/x-paper-id", paper.id);
                    } catch {
                      // Ignore in synthetic jsdom drag events
                    }
                  }}
                  onDragEnd={() => {
                    setDraggingPaperId(null);
                    setDropTargetProjectId(null);
                  }}
                  className={`group rounded-xl border p-3 transition ${
                    isSelected
                      ? "border-indigo-300 bg-indigo-50/50"
                      : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => focusPaperDetail(paper.id)}
                      className="flex-1 text-left"
                    >
                      <div className="line-clamp-2 text-xs font-medium leading-snug text-slate-900">
                        {paper.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span>{paper.year ?? t("common.dash")}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          N={paper.sample_size !== null ? formatNumber(paper.sample_size) : t("common.dash")}
                        </span>
                        <span>·</span>
                        <span className="tabular-nums">{t("common.pageShort", { page: paper.page_count })}</span>
                      </div>
                    </button>

                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                      {t(badge.key)}
                    </span>
                  </div>

                  {activeProjectId && (
                    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            ["included", "prisma.action.include"],
                            ["maybe", "prisma.action.maybe"],
                            ["excluded", "prisma.action.exclude"],
                          ] as const
                        ).map(([statusVal, labelKey]) => {
                          const isCurrent = paper.screening_status === statusVal;
                          return (
                            <button
                              key={statusVal}
                              type="button"
                              onClick={() => {
                                if (statusVal === "excluded") {
                                  setEditingNotePaperId(paper.id);
                                  setScreeningNoteText(paper.screening_note ?? "");
                                }
                                screeningMutation.mutate({
                                  paperId: paper.id,
                                  status: statusVal,
                                  note:
                                    statusVal === "excluded"
                                      ? (paper.screening_note ?? null)
                                      : null,
                                });
                              }}
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition ${
                                isCurrent
                                  ? SCREENING_STYLE[statusVal]
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              {t(labelKey)}
                            </button>
                          );
                        })}
                        {paper.screening_status === "excluded" && paper.screening_note && (
                          <span className="truncate text-[10px] text-rose-700" title={paper.screening_note}>
                            ({paper.screening_note})
                          </span>
                        )}
                      </div>

                      {editingNotePaperId === paper.id && (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={screeningNoteText}
                            onChange={(e) => setScreeningNoteText(e.target.value)}
                            placeholder={t("prisma.notePlaceholder")}
                            className="min-w-0 flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              screeningMutation.mutate({
                                paperId: paper.id,
                                status: "excluded",
                                note: screeningNoteText,
                              })
                            }
                            className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-700"
                          >
                            {t("prisma.saveNote")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`mt-2 flex items-center justify-end gap-1 transition-opacity ${
                      isSelected || confirmDeletePaperId === paper.id
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                    }`}
                  >
                    {confirmDeletePaperId === paper.id ? (
                      <>
                        <span className="mr-1 text-[11px] font-medium text-rose-700">
                          {t("sidebar.confirmDelete")}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeletePaperId(null);
                            deleteMutation.mutate(paper.id);
                          }}
                          disabled={deleteMutation.isPending}
                          className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          {t("common.confirm")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePaperId(null)}
                          className="rounded px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-200/70"
                        >
                          {t("common.cancel")}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => reprocessMutation.mutate(paper.id)}
                          disabled={reprocessMutation.isPending}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-200/70"
                          title={t("sidebar.reprocessTooltip")}
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>{t("sidebar.reprocess")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePaperId(paper.id)}
                          disabled={deleteMutation.isPending}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50"
                          title={t("sidebar.deleteTooltip")}
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{t("common.delete")}</span>
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
