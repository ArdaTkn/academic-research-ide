import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { OllamaPullProgress } from "@/types/contracts";

type WizardMode = "ollama" | "cloud" | "library";

interface CloudPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
}

const CLOUD_PRESETS: CloudPreset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
  },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
];

const RECOMMENDED_OLLAMA_MODELS = [
  "qwen2.5:7b-instruct",
  "llama3.1:8b",
  "mistral:7b",
  "gemma2:9b",
];

const KNOWN_CLOUD_DEFAULT_MODELS = new Set([
  "qwen2.5:7b-instruct",
  "qwen2.5:14b",
  "gpt-4o-mini",
  "gemini-2.5-flash",
  "llama-3.3-70b-versatile",
  "openai/gpt-4o-mini",
]);

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

export function OnboardingWizardModal() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const isOpen = useWorkspaceStore((s) => s.isOnboardingOpen);
  const setOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [mode, setMode] = useState<WizardMode>("ollama");
  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434/v1");
  const [ollamaModel, setOllamaModel] = useState("qwen2.5:7b-instruct");
  const [pullProgress, setPullProgress] = useState<OllamaPullProgress | null>(null);
  const [isPulling, setIsPulling] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);

  const [cloudBaseUrl, setCloudBaseUrl] = useState("https://api.openai.com/v1");
  const [cloudModel, setCloudModel] = useState("gpt-4o-mini");
  const [cloudApiKey, setCloudApiKey] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isSeedingDemo, setIsSeedingDemo] = useState(false);
  const [demoMessage, setDemoMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    enabled: isOpen,
  });

  const ollamaStatusQuery = useQuery({
    queryKey: ["ollama-status", ollamaUrl],
    queryFn: () => apiClient.getOllamaStatus(ollamaUrl),
    enabled: isOpen && mode === "ollama",
    retry: false,
  });

  const configSyncedRef = useRef(false);

  const chooseMode = (next: WizardMode) => {
    // User's explicit choice must never be overwritten by a late config response.
    configSyncedRef.current = true;
    setMode(next);
  };

  useEffect(() => {
    if (!isOpen) {
      configSyncedRef.current = false;
    }
  }, [isOpen]);

  useEffect(() => {
    const cfg = configQuery.data;
    if (!cfg || !isOpen || configSyncedRef.current) return;
    configSyncedRef.current = true;
    if (cfg.ai_mode === "library_only") {
      setMode("library");
    } else if (cfg.llm_provider === "ollama") {
      setMode("ollama");
      if (cfg.llm_base_url) setOllamaUrl(cfg.llm_base_url);
      if (cfg.llm_model) setOllamaModel(cfg.llm_model);
    } else {
      setMode("cloud");
      if (cfg.llm_base_url) setCloudBaseUrl(cfg.llm_base_url);
      if (cfg.llm_model) setCloudModel(cfg.llm_model);
    }
  }, [configQuery.data, isOpen]);

  if (!isOpen) return null;

  const invalidateWorkspaceQueries = async () => {
    await queryClient.invalidateQueries({ queryKey: ["config"] });
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    await queryClient.invalidateQueries({ queryKey: ["papers"] });
    await queryClient.invalidateQueries({ queryKey: ["matrix"] });
    await queryClient.invalidateQueries({ queryKey: ["matrix-methods"] });
    await queryClient.invalidateQueries({ queryKey: ["graph"] });
    await queryClient.invalidateQueries({ queryKey: ["neural-map"] });
    await queryClient.invalidateQueries({ queryKey: ["overview-analytics"] });
    await queryClient.invalidateQueries({ queryKey: ["drafts"] });
    await queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
    await queryClient.invalidateQueries({ queryKey: ["project-prisma"] });
  };

  const handlePullOllama = async () => {
    if (!ollamaModel.trim()) return;
    setIsPulling(true);
    setPullError(null);
    setPullProgress({ status: "starting", percent: 0, done: false });
    try {
      await apiClient.pullOllamaModel(
        ollamaModel.trim(),
        (progress) => setPullProgress(progress),
        ollamaUrl.trim() || undefined
      );
      await ollamaStatusQuery.refetch();
      pushToast("success", t("onboarding.ollamaPulled", { model: ollamaModel.trim() }));
    } catch (err) {
      setPullError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsPulling(false);
    }
  };

  const handleTestCloud = async () => {
    setIsTesting(true);
    setTestResult(null);
    setActionError(null);
    try {
      const res = await apiClient.testConfigConnection({
        llm_provider: "openai",
        llm_base_url: cloudBaseUrl.trim(),
        llm_model: cloudModel.trim(),
        llm_api_key: cloudApiKey.trim() ? cloudApiKey.trim() : null,
      });
      setTestResult({
        ok: res.ok,
        msg: res.message,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        msg: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleFinish = async () => {
    setIsSaving(true);
    setActionError(null);
    try {
      if (mode === "library") {
        await apiClient.patchConfig({
          embedding_provider: "local_hash",
          ai_mode: "library_only",
          onboarding_completed: true,
        });
      } else if (mode === "ollama") {
        await apiClient.patchConfig({
          llm_provider: "ollama",
          llm_base_url: ollamaUrl.trim() || "http://127.0.0.1:11434/v1",
          llm_model: ollamaModel.trim() || "qwen2.5:7b-instruct",
          embedding_provider: "local_hash",
          ai_mode: "ai",
          onboarding_completed: true,
        });
      } else {
        await apiClient.patchConfig({
          llm_provider: "openai",
          llm_base_url: cloudBaseUrl.trim(),
          llm_model: cloudModel.trim(),
          ...(cloudApiKey.trim() ? { llm_api_key: cloudApiKey.trim() } : {}),
          embedding_provider: "local_hash",
          ai_mode: "ai",
          onboarding_completed: true,
        });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["config"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
      ]);
      setOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSkip = async () => {
    setIsSaving(true);
    try {
      await apiClient.patchConfig({ onboarding_completed: true });
      await queryClient.invalidateQueries({ queryKey: ["config"] });
    } catch {
      // Closing wizard should still succeed even if backend patch fails transiently.
    } finally {
      setIsSaving(false);
      setOpen(false);
    }
  };

  const handleSeedDemo = async () => {
    setIsSeedingDemo(true);
    setActionError(null);
    setDemoMessage(null);
    try {
      const result = await apiClient.seedDemoWorkspace();
      await apiClient.patchConfig({ onboarding_completed: true });
      setActiveProjectId(result.project_id);
      if (result.draft_id) {
        setSelectedDraftId(result.draft_id);
      }
      setActiveTab("overview");
      await invalidateWorkspaceQueries();
      const msg = result.already_existed
        ? t("onboarding.demoAlreadyExists", { name: result.project_name })
        : t("onboarding.demoLoaded", { name: result.project_name });
      setDemoMessage(msg);
      pushToast("success", msg);
      setOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSeedingDemo(false);
    }
  };

  const installedModels = ollamaStatusQuery.data?.models ?? [];
  const ollamaRunning = Boolean(ollamaStatusQuery.data?.running);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2b241b]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-wizard-title"
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#dfd3bc] bg-[#faf6ee] p-6 text-[#2b241b] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#e5dac6] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#d6c29d] bg-[#f3ece0] text-[#935711]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 id="onboarding-wizard-title" className="text-lg font-semibold text-[#2b241b]">
                {t("onboarding.title")}
              </h2>
              <p className="text-xs text-[#6b5d4d]">{t("onboarding.subtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            aria-label={t("onboarding.skipLater")}
            className="rounded-lg p-1.5 text-[#6b5d4d] hover:bg-[#efe6d6] hover:text-[#2b241b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode selection cards */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => chooseMode("ollama")}
            className={`rounded-xl border p-3.5 text-left transition ${
              mode === "ollama"
                ? "border-[#935711] bg-[#f5ebda] ring-1 ring-[#935711]/30"
                : "border-[#dfd3bc] bg-[#f6f0e4] hover:border-[#c8b89c]"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
              <Cpu className="h-4 w-4 text-[#935711]" />
              <span>{t("onboarding.mode.ollamaTitle")}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b5d4d]">
              {t("onboarding.mode.ollamaDesc")}
            </p>
          </button>

          <button
            type="button"
            onClick={() => chooseMode("cloud")}
            className={`rounded-xl border p-3.5 text-left transition ${
              mode === "cloud"
                ? "border-[#935711] bg-[#f5ebda] ring-1 ring-[#935711]/30"
                : "border-[#dfd3bc] bg-[#f6f0e4] hover:border-[#c8b89c]"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
              <Cloud className="h-4 w-4 text-[#935711]" />
              <span>{t("onboarding.mode.cloudTitle")}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b5d4d]">
              {t("onboarding.mode.cloudDesc")}
            </p>
          </button>

          <button
            type="button"
            onClick={() => chooseMode("library")}
            className={`rounded-xl border p-3.5 text-left transition ${
              mode === "library"
                ? "border-[#935711] bg-[#f5ebda] ring-1 ring-[#935711]/30"
                : "border-[#dfd3bc] bg-[#f6f0e4] hover:border-[#c8b89c]"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
              <BookOpen className="h-4 w-4 text-[#935711]" />
              <span>{t("onboarding.mode.libraryTitle")}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b5d4d]">
              {t("onboarding.mode.libraryDesc")}
            </p>
          </button>
        </div>

        {/* Active mode panel */}
        <div className="mt-4 rounded-xl border border-[#dfd3bc] bg-[#f5efe3] p-4">
          {mode === "ollama" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      ollamaRunning ? "bg-emerald-600" : "bg-amber-600"
                    }`}
                  />
                  <span className="font-medium text-[#2b241b]">
                    {ollamaRunning
                      ? t("onboarding.ollamaDetected", { count: installedModels.length })
                      : t("onboarding.ollamaNotRunning", { url: ollamaUrl })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {!ollamaRunning && (
                    <a
                      href="https://ollama.com/download"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-[#d6c29d] bg-[#faf6ee] px-2.5 py-1 text-[11px] font-medium text-[#7b480d] hover:bg-[#efe6d6]"
                    >
                      {t("onboarding.ollamaInstallLink")}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => ollamaStatusQuery.refetch()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#dfd3bc] bg-[#faf6ee] px-2.5 py-1 text-[11px] font-medium text-[#4f4335] hover:bg-[#efe6d6]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${ollamaStatusQuery.isFetching ? "animate-spin" : ""}`}
                    />
                    {t("onboarding.ollamaRefresh")}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.llmBaseUrl")}
                  </span>
                  <input
                    type="text"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                    className="w-full rounded-lg border border-[#d9ccb4] bg-[#faf6ee] px-3 py-1.5 font-mono text-xs text-[#2b241b]"
                  />
                </label>

                <label className="block text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.llmModel")}
                  </span>
                  <select
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    className="w-full rounded-lg border border-[#d9ccb4] bg-[#faf6ee] px-3 py-1.5 text-xs text-[#2b241b]"
                  >
                    {Array.from(new Set([...installedModels, ...RECOMMENDED_OLLAMA_MODELS])).map(
                      (m) => (
                        <option key={m} value={m}>
                          {installedModels.includes(m) ? `${m} ✓` : m}
                        </option>
                      )
                    )}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!ollamaRunning || isPulling}
                  onClick={handlePullOllama}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#935711] bg-[#935711] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#7b480d] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isPulling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {isPulling
                    ? t("onboarding.ollamaPulling", {
                        model: ollamaModel,
                        pct: pullProgress?.percent ?? 0,
                      })
                    : t("onboarding.ollamaPullBtn", { model: ollamaModel })}
                </button>
                {pullProgress?.done && !pullError && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t("onboarding.ollamaPulled", { model: ollamaModel })}
                  </span>
                )}
              </div>

              {isPulling && pullProgress && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#e4d8c3]">
                  <div
                    className="h-full bg-[#935711] transition-all"
                    style={{ width: `${Math.min(100, Math.max(4, pullProgress.percent ?? 0))}%` }}
                  />
                </div>
              )}

              {pullError && <p className="text-xs text-rose-700">{pullError}</p>}
            </div>
          )}

          {mode === "cloud" && (
            <div className="space-y-3">
              <div>
                <p className="mb-1.5 text-xs font-medium text-[#4f4335]">
                  {t("onboarding.cloudPresetLabel")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {CLOUD_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        const sameBase = normalizeUrl(cloudBaseUrl) === normalizeUrl(preset.baseUrl);
                        setCloudBaseUrl(preset.baseUrl);
                        if (!sameBase && (!cloudModel.trim() || KNOWN_CLOUD_DEFAULT_MODELS.has(cloudModel.trim()))) {
                          setCloudModel(preset.model);
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                        cloudBaseUrl === preset.baseUrl
                          ? "border-[#935711] bg-[#935711] text-white"
                          : "border-[#dfd3bc] bg-[#faf6ee] text-[#4f4335] hover:bg-[#efe6d6]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.llmBaseUrl")}
                  </span>
                  <input
                    type="text"
                    value={cloudBaseUrl}
                    onChange={(e) => setCloudBaseUrl(e.target.value)}
                    className="w-full rounded-lg border border-[#d9ccb4] bg-[#faf6ee] px-3 py-1.5 font-mono text-xs text-[#2b241b]"
                  />
                </label>

                <label className="block text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.llmModel")}
                  </span>
                  <input
                    type="text"
                    value={cloudModel}
                    onChange={(e) => setCloudModel(e.target.value)}
                    className="w-full rounded-lg border border-[#d9ccb4] bg-[#faf6ee] px-3 py-1.5 font-mono text-xs text-[#2b241b]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-[220px] flex-1 text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.apiKeyLabel")}
                  </span>
                  <input
                    type="password"
                    value={cloudApiKey}
                    onChange={(e) => setCloudApiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full rounded-lg border border-[#d9ccb4] bg-[#faf6ee] px-3 py-1.5 font-mono text-xs text-[#2b241b]"
                  />
                </label>
                <button
                  type="button"
                  disabled={isTesting}
                  onClick={handleTestCloud}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c29d] bg-[#faf6ee] px-3 py-1.5 text-xs font-medium text-[#4f4335] hover:bg-[#efe6d6] disabled:opacity-50"
                >
                  {isTesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {t("settings.testConnection")}
                </button>
              </div>

              {testResult && (
                <p className={`text-xs ${testResult.ok ? "text-emerald-700" : "text-rose-700"}`}>
                  {testResult.msg}
                </p>
              )}
            </div>
          )}

          {mode === "library" && (
            <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#4f4335]">
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[#935711]" />
              <p>{t("onboarding.mode.libraryDesc")}</p>
            </div>
          )}
        </div>

        {(actionError || demoMessage) && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              actionError
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
            }`}
          >
            {actionError ?? demoMessage}
          </div>
        )}

        {/* Footer actions */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#e5dac6] pt-4">
          <button
            type="button"
            disabled={isSeedingDemo || isSaving}
            onClick={handleSeedDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c29d] bg-[#f3ece0] px-3.5 py-2 text-xs font-medium text-[#7b480d] hover:bg-[#e8dcc7] disabled:opacity-50"
          >
            {isSeedingDemo ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {isSeedingDemo ? t("onboarding.seedingDemo") : t("onboarding.seedDemoBtn")}
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isSaving || isSeedingDemo}
              onClick={handleSkip}
              className="rounded-lg border border-[#dfd3bc] px-3.5 py-2 text-xs font-medium text-[#6b5d4d] hover:bg-[#efe6d6]"
            >
              {t("onboarding.skipLater")}
            </button>
            <button
              type="button"
              disabled={isSaving || isSeedingDemo}
              onClick={handleFinish}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#935711] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7b480d] disabled:opacity-50"
            >
              {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("onboarding.finishBtn")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
