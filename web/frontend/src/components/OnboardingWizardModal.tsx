import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Cloud, KeyRound, Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import {
  CLOUD_PROVIDERS,
  loadByokConfig,
  normalizeCloudProvider,
  saveByokConfig,
} from "@/lib/byok";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { CloudProviderId } from "@/types/contracts";

type WizardMode = "cloud" | "library";

const PROVIDER_LIST: CloudProviderId[] = ["gemini", "openai", "groq", "openrouter"];

export function OnboardingWizardModal() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const isOpen = useWorkspaceStore((s) => s.isOnboardingOpen);
  const setOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const initialByok = loadByokConfig();
  const [mode, setMode] = useState<WizardMode>(
    initialByok.aiMode === "library_only" ? "library" : "cloud",
  );
  const [provider, setProvider] = useState<CloudProviderId>(initialByok.provider);
  const [cloudModel, setCloudModel] = useState(initialByok.model);
  const [cloudApiKey, setCloudApiKey] = useState(initialByok.apiKey);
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

  const configSyncedRef = useRef(false);

  const chooseMode = (next: WizardMode) => {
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
    const localByok = loadByokConfig();
    if (cfg.ai_mode === "library_only") {
      setMode("library");
    } else {
      setMode("cloud");
      const nextProv = normalizeCloudProvider(localByok.provider || cfg.llm_provider);
      setProvider(nextProv);
      setCloudModel(localByok.model || cfg.llm_model || CLOUD_PROVIDERS[nextProv].defaultModel);
      setCloudApiKey(localByok.apiKey);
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
    await queryClient.invalidateQueries({ queryKey: ["usage-quota"] });
  };

  const handleTestCloud = async () => {
    setIsTesting(true);
    setTestResult(null);
    setActionError(null);
    try {
      const res = await apiClient.testConfigConnection({
        llm_provider: provider,
        llm_model: cloudModel.trim(),
        llm_api_key: cloudApiKey.trim() ? cloudApiKey.trim() : null,
      });
      setTestResult({ ok: res.ok, msg: res.message });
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
        saveByokConfig({ aiMode: "library_only", embeddingProvider: "local_hash" });
        await apiClient.patchConfig({
          embedding_provider: "local_hash",
          ai_mode: "library_only",
          onboarding_completed: true,
        });
      } else {
        const finalModel = cloudModel.trim() || CLOUD_PROVIDERS[provider].defaultModel;
        saveByokConfig({
          aiMode: "ai",
          provider,
          model: finalModel,
          apiKey: cloudApiKey.trim(),
          embeddingProvider: "local_hash",
        });
        await apiClient.patchConfig({
          llm_provider: provider,
          llm_model: finalModel,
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
      // Closing wizard should still succeed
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2b241b]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-wizard-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#dfd3bc] bg-[#faf6ee] p-6 text-[#2b241b] shadow-2xl">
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
            onClick={() => void handleSkip()}
            aria-label={t("onboarding.skipLater")}
            className="rounded-lg p-1.5 text-[#6b5d4d] hover:bg-[#efe6d6] hover:text-[#2b241b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-mode web selection cards */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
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

        <div className="mt-4 rounded-xl border border-[#dfd3bc] bg-[#f5efe3] p-4">
          {mode === "cloud" && (
            <div className="space-y-3">
              <div>
                <p className="mb-1.5 text-xs font-medium text-[#4f4335]">
                  {t("onboarding.cloudPresetLabel")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {PROVIDER_LIST.map((pid) => {
                    const meta = CLOUD_PROVIDERS[pid];
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          setProvider(pid);
                          setCloudModel(meta.defaultModel);
                          setTestResult(null);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          provider === pid
                            ? "border-[#935711] bg-[#935711] text-white"
                            : "border-[#dfd3bc] bg-[#faf6ee] text-[#4f4335] hover:bg-[#efe6d6]"
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="text-xs">
                  <span className="mb-1 block font-medium text-[#4f4335]">
                    {t("settings.llmBaseUrl")}
                  </span>
                  <div className="truncate rounded-lg border border-[#dfd3bc] bg-[#efe6d6]/70 px-3 py-1.5 font-mono text-[11px] text-[#5f5242]">
                    {CLOUD_PROVIDERS[provider].baseUrl}
                  </div>
                </div>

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
                    {t("settings.apiKey")}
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
                  onClick={() => void handleTestCloud()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c29d] bg-[#faf6ee] px-3 py-1.5 text-xs font-medium text-[#4f4335] hover:bg-[#efe6d6] disabled:opacity-50"
                >
                  {isTesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {t("settings.testConnection")}
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#6b5d4d]">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#935711]" />
                <span>{t("byok.browserOnlyNotice")}</span>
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

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#e5dac6] pt-4">
          <button
            type="button"
            disabled={isSeedingDemo || isSaving}
            onClick={() => void handleSeedDemo()}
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
              onClick={() => void handleSkip()}
              className="rounded-lg border border-[#dfd3bc] px-3.5 py-2 text-xs font-medium text-[#6b5d4d] hover:bg-[#efe6d6]"
            >
              {t("onboarding.skipLater")}
            </button>
            <button
              type="button"
              disabled={isSaving || isSeedingDemo}
              onClick={() => void handleFinish()}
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
