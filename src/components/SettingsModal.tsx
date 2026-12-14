import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, FolderSearch, KeyRound, Loader2, Save, Sparkles, Wand2, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { AiMode, ConnectionTestResponse, HealthResponse, UiLocale } from "@/types/contracts";
import { APP_VERSION } from "@/version";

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

export function SettingsModal() {
  const { t, setLocale } = useI18n();
  const isOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const setOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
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
  const [watchScanNotice, setWatchScanNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setTestResult(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (configQuery.data) {
      setUiLocale(currentLocale);
      setAiMode(configQuery.data.ai_mode ?? "ai");
      setLlmProvider(configQuery.data.llm_provider);
      setLlmBaseUrl(configQuery.data.llm_base_url);
      setLlmModel(configQuery.data.llm_model);
      setLlmApiKey("");
      setEmbeddingProvider(configQuery.data.embedding_provider);
      setEmbeddingBaseUrl(configQuery.data.embedding_base_url ?? "");
      setEmbeddingModel(configQuery.data.embedding_model);
      setEmbeddingDim(String(configQuery.data.embedding_dim));
      setWatchFolderPath(configQuery.data.watch_folder_path ?? "");
      setWatchFolderEnabled(Boolean(configQuery.data.watch_folder_enabled));
      setSaveNotice(null);
      setTestResult(null);
      setWatchScanNotice(null);
    }
  }, [configQuery.data, currentLocale]);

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
      });
    },
    onSuccess: (updated) => {
      setLocale(uiLocale);
      queryClient.setQueryData(["config"], updated);
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      void queryClient.invalidateQueries({ queryKey: ["graph"] });
      void queryClient.invalidateQueries({ queryKey: ["draft-audits"] });
      setLlmApiKey("");
      setSaveNotice(t("settings.saved"));
    },
  });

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-academic text-base font-semibold text-slate-900">{t("settings.title")}</h2>
              <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
                v{APP_VERSION}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">{t("settings.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {configQuery.isLoading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("settings.loading")}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setOnboardingOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-indigo-600" />
                    {t("settings.openWizardBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={seedDemoMutation.isPending}
                    onClick={() => seedDemoMutation.mutate()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {seedDemoMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                    )}
                    {t("settings.seedDemoBtn")}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <span>{t("settings.aiModeLabel")}</span>
                  <select
                    value={aiMode}
                    onChange={(e) => setAiMode(e.target.value as AiMode)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="ai">{t("settings.aiModeAi")}</option>
                    <option value="library_only">{t("settings.aiModeLibrary")}</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-xs font-medium text-slate-700">
                  {t("settings.uiLanguage")}
                  <select
                    value={uiLocale}
                    onChange={(e) => setUiLocale(e.target.value as UiLocale)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="en">English (EN)</option>
                    <option value="tr">Türkçe (TR)</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  {t("settings.llmProvider")}
                  <select
                    value={llmProvider}
                    onChange={(e) => handleProviderChange(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="ollama">{t("settings.provider.ollama")}</option>
                    <option value="lm_studio">{t("settings.provider.lmStudio")}</option>
                    <option value="openai">{t("settings.provider.openai")}</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  {t("settings.llmModel")}
                  <input
                    type="text"
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    required
                  />
                </label>
              </div>

              <div className="block text-xs font-medium text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="settings-llm-base-url">{t("settings.llmBaseUrl")}</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {QUICK_CLOUD_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setLlmProvider("openai");
                          setLlmBaseUrl(preset.baseUrl);
                          setLlmModel(preset.model);
                          setTestResult(null);
                        }}
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="settings-llm-base-url"
                  type="url"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  required
                />
              </div>

              <label className="block text-xs font-medium text-slate-700">
                <span className="flex items-center justify-between">
                  <span>{t("settings.apiKeyLabel")}</span>
                  {configQuery.data?.has_api_key && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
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
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <div className="border-t border-slate-200 pt-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t("settings.embeddingSection")}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <label className="block text-xs font-medium text-slate-700">
                    {t("settings.embeddingProvider")}
                    <select
                      value={embeddingProvider}
                      onChange={(e) => setEmbeddingProvider(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="openai_compatible">{t("settings.embeddingProvider.openaiCompatible")}</option>
                      <option value="local_hash">{t("settings.embeddingProvider.localHash")}</option>
                    </select>
                  </label>

                  <label className="block text-xs font-medium text-slate-700">
                    {t("settings.embeddingModel")}
                    <input
                      type="text"
                      value={embeddingModel}
                      onChange={(e) => setEmbeddingModel(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>

                  <label className="block text-xs font-medium text-slate-700">
                    {t("settings.embeddingDim")}
                    <input
                      type="number"
                      min={64}
                      value={embeddingDim}
                      onChange={(e) => setEmbeddingDim(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm tabular-nums text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                </div>

                <label className="mt-2.5 block text-xs font-medium text-slate-700">
                  {t("settings.embeddingBaseUrl")}
                  <input
                    type="text"
                    value={embeddingBaseUrl}
                    onChange={(e) => setEmbeddingBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434/v1"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="border-t border-slate-200 pt-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {t("settings.watchFolderTitle")}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setWatchScanNotice(null);
                      watchScanMutation.mutate();
                    }}
                    disabled={!watchFolderPath.trim() || watchScanMutation.isPending}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {watchScanMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <FolderSearch className="h-3 w-3 text-indigo-600" />
                    )}
                    <span>{t("settings.watchFolderScanBtn")}</span>
                  </button>
                </div>

                <label className="block text-xs font-medium text-slate-700">
                  {t("settings.watchFolderPathLabel")}
                  <input
                    type="text"
                    value={watchFolderPath}
                    onChange={(e) => setWatchFolderPath(e.target.value)}
                    placeholder={t("settings.watchFolderPathPlaceholder")}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>

                <label className="mt-2 flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={watchFolderEnabled}
                    onChange={(e) => setWatchFolderEnabled(e.target.checked)}
                    className="rounded border-slate-300 accent-amber-700"
                  />
                  <span>{t("settings.watchFolderEnabled")}</span>
                </label>

                {watchScanNotice && (
                  <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
                    {watchScanNotice}
                  </div>
                )}
              </div>
            </>
          )}

          {errorMessage && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {errorMessage}
            </div>
          )}
          {saveNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {saveNotice}
            </div>
          )}
          {testMutation.isError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {testMutation.error instanceof ApiClientError
                ? `${testMutation.error.error_code}: ${testMutation.error.message}`
                : t("err.backendUnreachable")}
            </div>
          )}
          {testResult && (
            <div
              className={`space-y-2 rounded-lg border px-3 py-2.5 text-xs ${
                testResult.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              <div className="font-medium">{testResult.message}</div>
              {testResult.ok && testResult.model_found === false && llmModel.trim() && (
                <div className="text-[11px] text-amber-800">
                  {t("settings.modelNotInList", { model: llmModel.trim() })}
                </div>
              )}
              {testResult.available_models.length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] font-medium opacity-85">
                    {t("settings.availableModels")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {testResult.available_models.slice(0, 12).map((modelId) => {
                      const active = llmModel.trim() === modelId;
                      return (
                        <button
                          key={modelId}
                          type="button"
                          onClick={() => setLlmModel(modelId)}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                            active
                              ? "border-indigo-400 bg-indigo-100 font-semibold text-indigo-800"
                              : "border-emerald-300 bg-white text-slate-800 hover:border-indigo-300"
                          }`}
                        >
                          {modelId}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/60 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setTestResult(null);
                  testMutation.mutate();
                }}
                disabled={testMutation.isPending || configQuery.isLoading || !llmBaseUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {testMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5 text-indigo-600" />
                )}
                <span>
                  {testMutation.isPending ? t("settings.testingConnection") : t("settings.testConnection")}
                </span>
              </button>
              <span
                className="hidden font-mono text-[11px] text-slate-500 sm:inline"
                title={t("settings.versionInfo")}
              >
                {t("settings.frontendVersion")} v{APP_VERSION} · {t("settings.backendVersion")} v
                {cachedHealth?.version ?? APP_VERSION}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t("common.close")}
              </button>
              <button
                type="submit"
                disabled={mutation.isPending || configQuery.isLoading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60"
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
