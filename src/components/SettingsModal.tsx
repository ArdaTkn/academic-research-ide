import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Download,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  AiMode,
  ConnectionTestResponse,
  HealthResponse,
  UiLocale,
  UpdateCheckResponse,
} from "@/types/contracts";
import { isTauriDesktop, openExternalUrl, pickNativeFolder } from "@/utils/nativeDialog";
import {
  checkNativeUpdate,
  type NativeUpdateHandle,
  type NativeUpdateProgress,
} from "@/utils/updater";
import { APP_VERSION } from "@/version";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PROVIDER_DEFAULT_URLS: Record<string, string> = {
  ollama: "http://127.0.0.1:11434/v1",
  lm_studio: "http://127.0.0.1:1234/v1",
  openai: "https://api.openai.com/v1",
};

const QUICK_CLOUD_PRESETS = [
  { label: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
];

const KNOWN_DEFAULT_MODELS = new Set([
  "qwen2.5:14b",
  "qwen2.5:7b-instruct",
  "gpt-4o-mini",
  "gemini-2.5-flash",
  "llama-3.3-70b-versatile",
  "openai/gpt-4o-mini",
]);

function normalizeProviderForSelect(provider: string | null | undefined): string {
  const p = (provider ?? "").trim().toLowerCase();
  if (p === "ollama" || p === "lm_studio" || p === "openai") {
    return p;
  }
  return "openai";
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

export function SettingsModal() {
  const { t, setLocale } = useI18n();
  const isOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const setOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedPaperId = useWorkspaceStore((s) => s.setSelectedPaperId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const currentLocale = useWorkspaceStore((s) => s.locale);
  const queryClient = useQueryClient();

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    enabled: isOpen,
  });

  const watchStatusQuery = useQuery({
    queryKey: ["watch-status"],
    queryFn: () => apiClient.getWatchFolderStatus(),
    enabled: isOpen,
    refetchInterval: isOpen ? 10_000 : false,
  });

  const backupSummaryQuery = useQuery({
    queryKey: ["backup-summary"],
    queryFn: () => apiClient.getBackupSummary(),
    enabled: isOpen,
  });

  const cachedHealth = queryClient.getQueryData<HealthResponse>(["health"]);

  const [uiLocale, setUiLocale] = useState<UiLocale>(currentLocale);
  const [aiMode, setAiMode] = useState<AiMode>("ai");
  const [llmProvider, setLlmProvider] = useState("ollama");
  const [llmBaseUrl, setLlmBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [llmModel, setLlmModel] = useState("qwen2.5:14b");
  const [llmApiKey, setLlmApiKey] = useState("");
  const [embeddingProvider, setEmbeddingProvider] = useState("openai_compatible");
  const [embeddingBaseUrl, setEmbeddingBaseUrl] = useState("");
  const [embeddingModel, setEmbeddingModel] = useState("BAAI/bge-small-en-v1.5");
  const [embeddingDim, setEmbeddingDim] = useState("384");
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ConnectionTestResponse | null>(null);
  const [watchFolderPath, setWatchFolderPath] = useState("");
  const [watchFolderEnabled, setWatchFolderEnabled] = useState(false);
  const [watchFolderIntervalSec, setWatchFolderIntervalSec] = useState("30");
  const [watchScanNotice, setWatchScanNotice] = useState<string | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const [backupBusy, setBackupBusy] = useState<"download" | "restore" | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckResponse | null>(null);
  const [nativeUpdate, setNativeUpdate] = useState<NativeUpdateHandle | null>(null);
  const [nativeUpdateProgress, setNativeUpdateProgress] = useState<NativeUpdateProgress | null>(null);
  const [activeSection, setActiveSection] = useState<"general" | "watch" | "backup">("general");
  const [modelSearch, setModelSearch] = useState("");
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      hydratedRef.current = false;
      setSaveNotice(null);
      setTestResult(null);
      setModelSearch("");
      setPendingRestoreFile(null);
      setBackupNotice(null);
      setBackupError(null);
      setUpdateStatus(null);
      setNativeUpdate(null);
      setNativeUpdateProgress(null);
      setActiveSection("general");
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !configQuery.data || hydratedRef.current) return;
    hydratedRef.current = true;
    setUiLocale(configQuery.data.ui_locale ?? currentLocale);
    setAiMode(configQuery.data.ai_mode ?? "ai");
    setLlmProvider(normalizeProviderForSelect(configQuery.data.llm_provider));
    setLlmBaseUrl(configQuery.data.llm_base_url);
    setLlmModel(configQuery.data.llm_model);
    setLlmApiKey("");
    setEmbeddingProvider(configQuery.data.embedding_provider);
    setEmbeddingBaseUrl(configQuery.data.embedding_base_url ?? "");
    setEmbeddingModel(configQuery.data.embedding_model);
    setEmbeddingDim(String(configQuery.data.embedding_dim));
    setWatchFolderPath(configQuery.data.watch_folder_path ?? "");
    setWatchFolderEnabled(Boolean(configQuery.data.watch_folder_enabled));
    setWatchFolderIntervalSec(String(configQuery.data.watch_folder_interval_sec ?? 30));
    setWatchScanNotice(null);
  }, [isOpen, configQuery.data, currentLocale]);

  const handleProviderChange = (nextProvider: string) => {
    setLlmProvider(nextProvider);
    setTestResult(null);
    const trimmed = llmBaseUrl.trim();
    const knownDefaults = new Set(Object.values(PROVIDER_DEFAULT_URLS));
    if (!trimmed || knownDefaults.has(trimmed)) {
      const nextDefault = PROVIDER_DEFAULT_URLS[nextProvider];
      if (nextDefault) {
        setLlmBaseUrl(nextDefault);
      }
    }
  };

  const testMutation = useMutation({
    mutationFn: () =>
      apiClient.testConfigConnection({
        llm_provider: llmProvider.trim(),
        llm_base_url: llmBaseUrl.trim(),
        llm_model: llmModel.trim(),
        llm_api_key: llmApiKey.trim() ? llmApiKey.trim() : null,
      }),
    onSuccess: (res) => {
      setTestResult(res);
    },
  });

  const updateCheckMutation = useMutation({
    mutationFn: async () => {
      const [apiRes, nativeHandle] = await Promise.all([
        apiClient.checkForUpdates(),
        isTauriDesktop() ? checkNativeUpdate().catch(() => null) : Promise.resolve(null),
      ]);
      return { apiRes, nativeHandle };
    },
    onSuccess: ({ apiRes, nativeHandle }) => {
      setUpdateStatus(apiRes);
      setNativeUpdate(nativeHandle);
      queryClient.setQueryData(["update-check"], apiRes);
      if (nativeHandle) {
        queryClient.setQueryData(["native-update-check"], nativeHandle);
      }
    },
  });

  const watchScanMutation = useMutation({
    mutationFn: () =>
      apiClient.scanWatchFolder({
        folder_path: watchFolderPath.trim() ? watchFolderPath.trim() : null,
      }),
    onSuccess: (res) => {
      setWatchScanNotice(
        t("settings.watchFolderScanResult", {
          scanned: res.scanned_files,
          enqueued: res.enqueued_count,
          skipped: res.skipped_existing_count,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["papers"] });
    },
  });

  const seedDemoMutation = useMutation({
    mutationFn: () => apiClient.seedDemoWorkspace(),
    onSuccess: async (res) => {
      await apiClient.patchConfig({ onboarding_completed: true });
      setActiveProjectId(res.project_id);
      if (res.draft_id) setSelectedDraftId(res.draft_id);
      setActiveTab("overview");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["config"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["papers"] }),
        queryClient.invalidateQueries({ queryKey: ["matrix"] }),
        queryClient.invalidateQueries({ queryKey: ["matrix-methods"] }),
        queryClient.invalidateQueries({ queryKey: ["graph"] }),
        queryClient.invalidateQueries({ queryKey: ["neural-map"] }),
        queryClient.invalidateQueries({ queryKey: ["overview-analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
        queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] }),
        queryClient.invalidateQueries({ queryKey: ["project-prisma"] }),
      ]);
      pushToast(
        "success",
        res.already_existed
          ? t("onboarding.demoAlreadyExists", { name: res.project_name })
          : t("onboarding.demoLoaded", { name: res.project_name }),
      );
      setOpen(false);
    },
  });

  const mutation = useMutation({
    mutationFn: () => {
      const parsedDim = Number.parseInt(embeddingDim, 10);
      const parsedInterval = Number.parseInt(watchFolderIntervalSec, 10);
      const clampedInterval = Number.isFinite(parsedInterval)
        ? Math.max(5, Math.min(3600, parsedInterval))
        : 30;
      return apiClient.patchConfig({
        llm_provider: llmProvider.trim(),
        llm_base_url: llmBaseUrl.trim(),
        llm_model: llmModel.trim(),
        llm_api_key: llmApiKey.trim() ? llmApiKey.trim() : null,
        embedding_provider: embeddingProvider.trim(),
        embedding_base_url: embeddingBaseUrl.trim() ? embeddingBaseUrl.trim() : null,
        embedding_model: embeddingModel.trim(),
        embedding_dim: Number.isFinite(parsedDim) && parsedDim > 0 ? parsedDim : null,
        ui_locale: uiLocale,
        ai_mode: aiMode,
        watch_folder_path: watchFolderPath.trim(),
        watch_folder_enabled: watchFolderEnabled,
        watch_folder_interval_sec: clampedInterval,
      });
    },
    onSuccess: (updated) => {
      hydratedRef.current = true;
      setLocale(uiLocale);
      setAiMode(updated.ai_mode ?? "ai");
      setLlmProvider(normalizeProviderForSelect(updated.llm_provider));
      setLlmBaseUrl(updated.llm_base_url);
      setLlmModel(updated.llm_model);
      queryClient.setQueryData(["config"], updated);
      queryClient.setQueryData<HealthResponse>(["health"], (prev) =>
        prev
          ? {
              ...prev,
              active_llm_provider: updated.llm_provider,
              active_llm_model: updated.llm_model,
            }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      void queryClient.invalidateQueries({ queryKey: ["graph"] });
      void queryClient.invalidateQueries({ queryKey: ["draft-audits"] });
      void queryClient.invalidateQueries({ queryKey: ["watch-status"] });
      setLlmApiKey("");
      setSaveNotice(t("settings.saved"));
    },
  });

  const handleBrowseWatchFolder = async () => {
    const selected = await pickNativeFolder(t("settings.watchFolderTitle"));
    if (selected) {
      setWatchFolderPath(selected);
    }
  };

  const handleDownloadBackup = async () => {
    setBackupBusy("download");
    setBackupError(null);
    setBackupNotice(null);
    try {
      const filename = await apiClient.downloadWorkspaceBackup();
      const msg = t("settings.backupDownloaded", { filename });
      setBackupNotice(msg);
      pushToast("success", msg);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : t("settings.backupFailed"));
    } finally {
      setBackupBusy(null);
    }
  };

  const handleRestoreFileChosen = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file) return;
    setBackupError(null);
    setBackupNotice(null);
    setPendingRestoreFile(file);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreFile) return;
    setBackupBusy("restore");
    setBackupError(null);
    setBackupNotice(null);
    try {
      const res = await apiClient.restoreWorkspaceBackup(pendingRestoreFile);
      setPendingRestoreFile(null);
      setActiveProjectId(null);
      setSelectedPaperId(null);
      setSelectedDraftId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["config"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["papers"] }),
        queryClient.invalidateQueries({ queryKey: ["matrix"] }),
        queryClient.invalidateQueries({ queryKey: ["matrix-methods"] }),
        queryClient.invalidateQueries({ queryKey: ["graph"] }),
        queryClient.invalidateQueries({ queryKey: ["neural-map"] }),
        queryClient.invalidateQueries({ queryKey: ["overview-analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
        queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] }),
        queryClient.invalidateQueries({ queryKey: ["project-prisma"] }),
        queryClient.invalidateQueries({ queryKey: ["backup-summary"] }),
        queryClient.invalidateQueries({ queryKey: ["watch-status"] }),
      ]);
      const msg = t("settings.backupRestored", {
        papers: res.restored_papers,
        projects: res.restored_projects,
        drafts: res.restored_drafts,
      });
      setBackupNotice(msg);
      pushToast("success", msg);
    } catch (err) {
      setBackupError(
        err instanceof ApiClientError
          ? `${err.error_code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : t("settings.backupFailed"),
      );
    } finally {
      setBackupBusy(null);
    }
  };

  if (!isOpen) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSaveNotice(null);
    mutation.mutate();
  };

  const errorMessage =
    mutation.error instanceof ApiClientError
      ? `${mutation.error.error_code}: ${mutation.error.message}`
      : mutation.isError
        ? t("settings.saveFailed")
        : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1e1912]/40 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#dfd5c3] bg-[#faf6ee] shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#dfd5c3] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-academic text-base font-semibold text-[#2b241b]">{t("settings.title")}</h2>
              <span className="rounded-full border border-[#dfc088] bg-[#f7ebd4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#7b460c]">
                v{APP_VERSION}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#746653]">{t("settings.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-[#746653] hover:bg-[#efe7d8] hover:text-[#2b241b]"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Sekmeli Ayarlar Çubuğu */}
        <div className="shrink-0 border-b border-[#dfd5c3] bg-[#f3ece0]/75 px-5 py-2">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#efe7d8] p-1 text-xs font-medium">
            {(
              [
                { id: "general", labelKey: "settings.tab.general" },
                { id: "watch", labelKey: "settings.tab.watch" },
                { id: "backup", labelKey: "settings.tab.backup" },
              ] as const
            ).map((tab) => {
              const active = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSection(tab.id)}
                  className={`rounded-lg px-3 py-1.5 transition ${
                    active
                      ? "bg-[#faf6ee] text-[#7b460c] shadow-xs"
                      : "text-[#5f5242] hover:text-[#2b241b]"
                  }`}
                >
                  {t(tab.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {configQuery.isLoading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-[#746653]">
              <Loader2 className="h-4 w-4 animate-spin text-[#935711]" />
              {t("settings.loading")}
            </div>
          ) : (
            <>
              {activeSection === "general" && (
                <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/75 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setOnboardingOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 py-1 text-xs font-medium text-[#4c4134] hover:bg-[#efe7d8]"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-[#935711]" />
                    {t("settings.openWizardBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={seedDemoMutation.isPending}
                    onClick={() => seedDemoMutation.mutate()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 py-1 text-xs font-medium text-[#4c4134] hover:bg-[#efe7d8] disabled:opacity-50"
                  >
                    {seedDemoMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-[#935711]" />
                    )}
                    {t("settings.seedDemoBtn")}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-[#4c4134]">
                  <span>{t("settings.aiModeLabel")}</span>
                  <select
                    value={aiMode}
                    onChange={(e) => setAiMode(e.target.value as AiMode)}
                    className="rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2 py-1 text-xs text-[#2b241b] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="ai">{t("settings.aiModeAi")}</option>
                    <option value="library_only">{t("settings.aiModeLibrary")}</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-xs font-medium text-[#4c4134]">
                  {t("settings.uiLanguage")}
                  <select
                    value={uiLocale}
                    onChange={(e) => setUiLocale(e.target.value as UiLocale)}
                    className="mt-1.5 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="en">English (EN)</option>
                    <option value="tr">Türkçe (TR)</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-[#4c4134]">
                  {t("settings.llmProvider")}
                  <select
                    value={llmProvider}
                    onChange={(e) => handleProviderChange(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="ollama">{t("settings.provider.ollama")}</option>
                    <option value="lm_studio">{t("settings.provider.lmStudio")}</option>
                    <option value="openai">{t("settings.provider.openai")}</option>
                  </select>
                </label>

                <div className="block text-xs font-medium text-[#4c4134]">
                  <label htmlFor="settings-llm-model" className="block">
                    {t("settings.llmModel")}
                  </label>
                  <input
                    id="settings-llm-model"
                    type="text"
                    value={llmModel}
                    onChange={(e) => {
                      setLlmModel(e.target.value);
                      setSaveNotice(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    required
                  />
                  {configQuery.data?.llm_model && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {llmModel.trim() === configQuery.data.llm_model ? (
                        <span className="inline-flex items-center rounded border border-[#bad2b5] bg-[#ebf2ea] px-1.5 py-0.5 font-medium text-[#1d4229]">
                          {t("settings.modelSavedBadge")}
                        </span>
                      ) : (
                        <>
                          <span className="inline-flex items-center rounded border border-[#e3c387] bg-[#fcf2dc] px-1.5 py-0.5 font-medium text-[#774b0d]">
                            {t("settings.modelUnsavedBadge", { saved: configQuery.data.llm_model })}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (!configQuery.data) return;
                              setLlmProvider(normalizeProviderForSelect(configQuery.data.llm_provider));
                              setLlmBaseUrl(configQuery.data.llm_base_url);
                              setLlmModel(configQuery.data.llm_model);
                              setSaveNotice(null);
                            }}
                            className="font-semibold text-[#935711] underline hover:text-[#7b460c]"
                          >
                            {t("settings.revertSavedModel")}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="block text-xs font-medium text-[#4c4134]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="settings-llm-base-url">{t("settings.llmBaseUrl")}</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {QUICK_CLOUD_PRESETS.map((preset) => {
                      const isActivePreset = normalizeUrl(llmBaseUrl) === normalizeUrl(preset.baseUrl);
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            const sameBase = normalizeUrl(llmBaseUrl) === normalizeUrl(preset.baseUrl);
                            setLlmProvider("openai");
                            setLlmBaseUrl(preset.baseUrl);
                            if (!sameBase && (!llmModel.trim() || KNOWN_DEFAULT_MODELS.has(llmModel.trim()))) {
                              setLlmModel(preset.model);
                            }
                            setSaveNotice(null);
                            setTestResult(null);
                          }}
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                            isActivePreset
                              ? "border-[#935711] bg-[#935711] text-[#fffdf8]"
                              : "border-[#dfd5c3] bg-[#f3ece0] text-[#4c4134] hover:bg-[#efe7d8]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <input
                  id="settings-llm-base-url"
                  type="url"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 font-mono text-xs text-[#2b241b] focus:border-[#935711] focus:outline-none"
                  required
                />
              </div>

              <label className="block text-xs font-medium text-[#4c4134]">
                <span className="flex items-center justify-between">
                  <span>{t("settings.apiKeyLabel")}</span>
                  {configQuery.data?.has_api_key && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#efe7d8] px-1.5 py-0.5 font-mono text-[11px] text-[#5f5242]">
                      <KeyRound className="h-3 w-3" />
                      {configQuery.data.llm_api_key_masked}
                    </span>
                  )}
                </span>
                <input
                  type="password"
                  value={llmApiKey}
                  onChange={(e) => setLlmApiKey(e.target.value)}
                  placeholder={t("settings.apiKeyPlaceholder")}
                  className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                />
              </label>

              <details className="rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/60 px-3.5 py-2.5">
                <summary className="cursor-pointer select-none text-xs font-semibold text-[#4c4134]">
                  {t("settings.advancedEmbeddingToggle")}
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block text-xs font-medium text-[#4c4134]">
                    {t("settings.embeddingProvider")}
                    <select
                      value={embeddingProvider}
                      onChange={(e) => setEmbeddingProvider(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    >
                      <option value="openai_compatible">{t("settings.embeddingProvider.openaiCompatible")}</option>
                      <option value="local_hash">{t("settings.embeddingProvider.localHash")}</option>
                    </select>
                  </label>

                  <label className="block text-xs font-medium text-[#4c4134]">
                    {t("settings.embeddingModel")}
                    <input
                      type="text"
                      value={embeddingModel}
                      onChange={(e) => setEmbeddingModel(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    />
                  </label>

                  <label className="block text-xs font-medium text-[#4c4134]">
                    {t("settings.embeddingDim")}
                    <input
                      type="number"
                      min={64}
                      value={embeddingDim}
                      onChange={(e) => setEmbeddingDim(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 text-sm tabular-nums text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    />
                  </label>
                </div>

                <label className="mt-2.5 block text-xs font-medium text-[#4c4134]">
                  {t("settings.embeddingBaseUrl")}
                  <input
                    type="text"
                    value={embeddingBaseUrl}
                    onChange={(e) => setEmbeddingBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434/v1"
                    className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-2 font-mono text-xs text-[#2b241b] focus:border-[#935711] focus:outline-none"
                  />
                </label>
              </details>
                </>
              )}

              {activeSection === "watch" && (
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#2b241b]">
                    {t("settings.watchFolderTitle")}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setWatchScanNotice(null);
                      watchScanMutation.mutate();
                    }}
                    disabled={!watchFolderPath.trim() || watchScanMutation.isPending}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#dfd5c3] bg-[#fcf9f3] px-2.5 py-1 text-[11px] font-medium text-[#4c4134] hover:bg-[#f3ece0] disabled:opacity-50"
                  >
                    {watchScanMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <FolderSearch className="h-3 w-3 text-[#935711]" />
                    )}
                    <span>{t("settings.watchFolderScanBtn")}</span>
                  </button>
                </div>

                <div className="block text-xs font-medium text-[#4c4134]">
                  <label htmlFor="settings-watch-folder-path">{t("settings.watchFolderPathLabel")}</label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      id="settings-watch-folder-path"
                      type="text"
                      value={watchFolderPath}
                      onChange={(e) => setWatchFolderPath(e.target.value)}
                      placeholder={t("settings.watchFolderPathPlaceholder")}
                      className="min-w-0 flex-1 rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-1.5 font-mono text-xs text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    />
                    {isTauriDesktop() && (
                      <button
                        type="button"
                        onClick={() => void handleBrowseWatchFolder()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-1.5 text-xs font-medium text-[#4c4134] hover:bg-[#f3ece0]"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-[#935711]" />
                        <span>{t("settings.watchFolderBrowseBtn")}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="flex items-start gap-2 text-xs text-[#4c4134] sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={watchFolderEnabled}
                      onChange={(e) => setWatchFolderEnabled(e.target.checked)}
                      className="mt-0.5 rounded border-[#cfc2ac] accent-[#935711]"
                    />
                    <span>
                      <span className="block font-medium">{t("settings.watchFolderEnabled")}</span>
                      <span className="block text-[11px] text-[#746653]">{t("settings.watchFolderAutoDesc")}</span>
                    </span>
                  </label>

                  <label className="block text-xs font-medium text-[#4c4134]">
                    {t("settings.watchFolderIntervalLabel")}
                    <input
                      type="number"
                      min={5}
                      max={3600}
                      value={watchFolderIntervalSec}
                      onChange={(e) => setWatchFolderIntervalSec(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-1 text-xs tabular-nums text-[#2b241b] focus:border-[#935711] focus:outline-none"
                    />
                  </label>
                </div>

                {watchStatusQuery.data && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/75 px-3 py-2 text-[11px] text-[#5f5242]">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          watchStatusQuery.data.running ? "bg-emerald-500" : "bg-slate-400"
                        }`}
                      />
                      {watchStatusQuery.data.running
                        ? t("settings.watchFolderStatusActive", { sec: watchStatusQuery.data.interval_sec })
                        : t("settings.watchFolderStatusIdle")}
                    </span>
                    {watchStatusQuery.data.last_scan_at && (
                      <span className="font-mono text-[10px] text-[#746653]">
                        {t("settings.watchFolderLastScan", {
                          time: watchStatusQuery.data.last_scan_at.replace("T", " ").replace("Z", " UTC"),
                        })}
                      </span>
                    )}
                  </div>
                )}

                {watchScanNotice && (
                  <div className="mt-2.5 rounded-xl border border-[#bad2b5] bg-[#ebf2ea] px-3 py-2 text-[11px] text-[#1d4229]">
                    {watchScanNotice}
                  </div>
                )}
              </div>
              )}

              {activeSection === "backup" && (
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2b241b]">
                      <HardDrive className="h-3.5 w-3.5 text-[#935711]" />
                      <span>{t("settings.backupTitle")}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#746653]">{t("settings.backupSubtitle")}</p>
                  </div>
                </div>

                {backupSummaryQuery.data && (
                  <div className="mt-2.5 rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/75 px-3 py-2 text-[11px] text-[#4c4134]">
                    {t("settings.backupSummary", {
                      papers: backupSummaryQuery.data.paper_count,
                      projects: backupSummaryQuery.data.project_count,
                      drafts: backupSummaryQuery.data.draft_count,
                      pdfs: backupSummaryQuery.data.pdf_file_count,
                      size: formatBytes(backupSummaryQuery.data.total_size_bytes),
                    })}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={backupBusy !== null}
                    onClick={() => void handleDownloadBackup()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-3 py-1.5 text-xs font-medium text-[#4c4134] hover:bg-[#f3ece0] disabled:opacity-50"
                  >
                    {backupBusy === "download" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-[#935711]" />
                    )}
                    <span>
                      {backupBusy === "download"
                        ? t("settings.backupDownloading")
                        : t("settings.backupDownloadBtn")}
                    </span>
                  </button>

                  <input
                    ref={restoreInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={handleRestoreFileChosen}
                  />
                  <button
                    type="button"
                    disabled={backupBusy !== null}
                    onClick={() => restoreInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#cfc2ac] bg-[#fcf9f3] px-3 py-1.5 text-xs font-medium text-[#4c4134] hover:bg-[#f3ece0] disabled:opacity-50"
                  >
                    {backupBusy === "restore" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-[#935711]" />
                    )}
                    <span>
                      {backupBusy === "restore"
                        ? t("settings.backupRestoring")
                        : t("settings.backupRestoreBtn")}
                    </span>
                  </button>
                </div>

                {pendingRestoreFile && (
                  <div className="mt-2.5 rounded-xl border border-[#e7c87e] bg-[#faf0d7] p-3 text-xs text-[#4c2f09]">
                    <p className="leading-snug">
                      {t("settings.backupRestoreConfirm", { name: pendingRestoreFile.name })}
                    </p>
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingRestoreFile(null)}
                        className="rounded-lg border border-[#e7c87e] bg-[#faf6ee] px-2.5 py-1 text-[11px] font-medium text-[#4c4134] hover:bg-[#f3ece0]"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy !== null}
                        onClick={() => void handleConfirmRestore()}
                        className="rounded-lg bg-[#935711] px-3 py-1 text-[11px] font-semibold text-[#fffdf8] hover:bg-[#7b460c] disabled:opacity-50"
                      >
                        {t("settings.backupRestoreBtn")}
                      </button>
                    </div>
                  </div>
                )}

                {backupNotice && (
                  <div className="mt-2.5 rounded-xl border border-[#bad2b5] bg-[#ebf2ea] px-3 py-2 text-[11px] text-[#1d4229]">
                    {backupNotice}
                  </div>
                )}
                {backupError && (
                  <div className="mt-2.5 rounded-xl border border-[#dfb3aa] bg-[#f7e9e6] px-3 py-2 text-[11px] text-[#6e2018]">
                    {backupError}
                  </div>
                )}
              </div>
              )}

              {/* Her sekmeden erişilebilir sürüm güncelleme denetimi */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/60 px-3 py-2">
                <button
                  type="button"
                  disabled={updateCheckMutation.isPending}
                  onClick={() => updateCheckMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2.5 py-1 text-xs font-medium text-[#4c4134] hover:bg-[#efe7d8] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#935711] ${
                      updateCheckMutation.isPending ? "animate-spin" : ""
                    }`}
                  />
                  <span>
                    {updateCheckMutation.isPending
                      ? t("settings.checkingUpdates")
                      : t("settings.checkUpdatesBtn")}
                  </span>
                </button>

                {updateStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {(nativeUpdate || (updateStatus.update_available && updateStatus.latest_version)) ? (
                      <>
                        <span className="font-medium text-[#613d0b]">
                          {t("settings.updateAvailable", {
                            version: nativeUpdate?.version ?? updateStatus.latest_version ?? "",
                          })}
                        </span>
                        {nativeUpdate ? (
                          <button
                            type="button"
                            disabled={nativeUpdateProgress !== null}
                            onClick={() => {
                              const fallbackUrl =
                                updateStatus.download_url ??
                                updateStatus.release_url ??
                                "https://github.com/ArdaTkn/academic-research-ide/releases/latest";
                              void nativeUpdate.install(setNativeUpdateProgress).catch(() => {
                                setNativeUpdateProgress(null);
                                pushToast("error", t("update.installFailed"));
                                void openExternalUrl(fallbackUrl);
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-[#935711] px-2.5 py-0.5 font-semibold text-[#fffdf8] hover:bg-[#7b460c] disabled:opacity-70"
                          >
                            {nativeUpdateProgress && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>
                              {nativeUpdateProgress
                                ? nativeUpdateProgress.phase === "installing" ||
                                  nativeUpdateProgress.percent === null
                                  ? t("update.installing")
                                  : t("update.downloadingPct", { pct: nativeUpdateProgress.percent })
                                : t("update.installNowBtn")}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void openExternalUrl(
                                updateStatus.download_url ??
                                  updateStatus.release_url ??
                                  "https://github.com/ArdaTkn/academic-research-ide/releases/latest",
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md bg-[#935711] px-2 py-0.5 font-semibold text-[#fffdf8] hover:bg-[#7b460c]"
                          >
                            <span>{t("settings.updateDownloadBtn")}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </>
                    ) : updateStatus.checked ? (
                      <span className="text-[#245233]">
                        {t("settings.updateUpToDate", { version: updateStatus.current_version })}
                      </span>
                    ) : (
                      <span className="text-[#746653]">{t("settings.updateCheckOffline")}</span>
                    )}
                  </div>
                ) : (
                  <span
                    className="font-mono text-[11px] text-[#746653]"
                    title={t("settings.versionInfo")}
                  >
                    {t("settings.frontendVersion")} v{APP_VERSION} · {t("settings.backendVersion")} v
                    {cachedHealth?.version ?? APP_VERSION}
                  </span>
                )}
              </div>
            </>
          )}

          {errorMessage && (
            <div className="rounded-xl border border-[#dfb3aa] bg-[#f7e9e6] px-3 py-2 text-xs text-[#6e2018]">
              {errorMessage}
            </div>
          )}
          {saveNotice && (
            <div className="rounded-xl border border-[#bad2b5] bg-[#ebf2ea] px-3 py-2 text-xs text-[#1d4229]">
              {saveNotice}
            </div>
          )}
          {testMutation.isError && (
            <div className="rounded-xl border border-[#dfb3aa] bg-[#f7e9e6] px-3 py-2 text-xs text-[#6e2018]">
              {testMutation.error instanceof ApiClientError
                ? `${testMutation.error.error_code}: ${testMutation.error.message}`
                : t("err.backendUnreachable")}
            </div>
          )}
          {testResult && (
            <div
              className={`space-y-2 rounded-xl border px-3 py-2.5 text-xs ${
                testResult.ok
                  ? "border-[#bad2b5] bg-[#ebf2ea] text-[#1d4229]"
                  : "border-[#dfb3aa] bg-[#f7e9e6] text-[#6e2018]"
              }`}
            >
              <div className="font-medium">{testResult.message}</div>
              {testResult.ok && testResult.model_found === false && llmModel.trim() && (
                <div className="text-[11px] text-[#774b0d]">
                  {t("settings.modelNotInList", { model: llmModel.trim() })}
                </div>
              )}
              {testResult.available_models.length > 0 && (() => {
                const queryTerm = modelSearch.trim().toLowerCase();
                const filteredModels = queryTerm
                  ? testResult.available_models.filter((m) => m.toLowerCase().includes(queryTerm))
                  : testResult.available_models;
                const shownModels = filteredModels.slice(0, 24);
                return (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-medium opacity-85">
                        {t("settings.availableModels")}
                      </div>
                      {testResult.available_models.length > 12 && (
                        <span className="text-[10px] tabular-nums opacity-75">
                          {t("settings.showingModelsCount", {
                            shown: shownModels.length,
                            total: filteredModels.length,
                          })}
                        </span>
                      )}
                    </div>
                    {testResult.available_models.length > 12 && (
                      <input
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={t("settings.filterModelsPlaceholder")}
                        className="w-full rounded-md border border-[#cfc2ac] bg-[#fcf9f3] px-2.5 py-1 font-mono text-[11px] text-[#2b241b] focus:border-[#935711] focus:outline-none"
                      />
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {shownModels.map((modelId) => {
                        const active = llmModel.trim() === modelId;
                        return (
                          <button
                            key={modelId}
                            type="button"
                            onClick={() => {
                              setLlmModel(modelId);
                              setSaveNotice(null);
                            }}
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                              active
                                ? "border-[#b88132] bg-[#f7ebd4] font-semibold text-[#7b460c]"
                                : "border-[#91b58b] bg-[#faf6ee] text-[#2b241b] hover:border-[#b88132]"
                            }`}
                          >
                            {modelId}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#dfd5c3] bg-[#f3ece0]/70 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setTestResult(null);
                  testMutation.mutate();
                }}
                disabled={testMutation.isPending || configQuery.isLoading || !llmBaseUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-3 py-2 text-xs font-medium text-[#4c4134] hover:bg-[#efe7d8] disabled:opacity-60"
              >
                {testMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5 text-[#935711]" />
                )}
                <span>
                  {testMutation.isPending ? t("settings.testingConnection") : t("settings.testConnection")}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-[#dfd5c3] px-3.5 py-2 text-xs font-medium text-[#4c4134] hover:bg-[#efe7d8]"
              >
                {t("common.close")}
              </button>
              <button
                type="submit"
                disabled={mutation.isPending || configQuery.isLoading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-medium text-[#fffdf8] shadow-xs hover:bg-[#7b460c] disabled:opacity-60"
              >
                {mutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>{t("common.save")}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
