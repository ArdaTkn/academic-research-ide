import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  CheckCircle2,
  Cpu,
  Database,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";

import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import {
  CLOUD_PROVIDERS,
  clearByokApiKey,
  loadByokConfig,
  normalizeCloudProvider,
  saveByokConfig,
} from "@/lib/byok";
import { getCurrentUserEmail, isDevAuthMode, signOutUser } from "@/lib/supabase";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { AiMode, CloudProviderId, ConnectionTestResponse, UiLocale } from "@/types/contracts";

const PROVIDER_LIST = Object.values(CLOUD_PROVIDERS);

const PROVIDER_DOCS_URLS: Record<CloudProviderId, string> = {
  gemini: "https://aistudio.google.com/apikey",
  openai: "https://platform.openai.com/api-keys",
  groq: "https://console.groq.com/keys",
  openrouter: "https://openrouter.ai/keys",
};

type SettingsTab = "ai" | "account";

export function SettingsModal() {
  const { t, setLocale } = useI18n();
  const queryClient = useQueryClient();

  const isOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const setTutorialOpen = useWorkspaceStore((s) => s.setTutorialOpen);

  const [activeTab, setActiveTab] = useState<SettingsTab>("ai");
  const [aiMode, setAiMode] = useState<AiMode>("ai");
  const [uiLocale, setUiLocale] = useState<UiLocale>("en");
  const [provider, setProvider] = useState<CloudProviderId>("gemini");
  const [model, setModel] = useState<string>(CLOUD_PROVIDERS.gemini.defaultModel);
  const [apiKey, setApiKey] = useState<string>("");
  const [sessionOnlyKey, setSessionOnlyKey] = useState<boolean>(false);
  const [embeddingProvider, setEmbeddingProvider] = useState<"local_hash" | "openai_compatible">(
    "local_hash",
  );
  const [modelFilter, setModelFilter] = useState<string>("");
  const [testResult, setTestResult] = useState<ConnectionTestResponse | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    enabled: isOpen,
  });

  const usageQuery = useQuery({
    queryKey: ["usage-quota"],
    queryFn: () => apiClient.getUsage(),
    enabled: isOpen,
  });

  useEffect(() => {
    if (!isOpen) return;
    const byok = loadByokConfig();
    setAiMode(byok.aiMode);
    setProvider(byok.provider);
    setModel(byok.model);
    setApiKey(byok.apiKey);
    setSessionOnlyKey(byok.sessionOnlyKey ?? false);
    setEmbeddingProvider(byok.embeddingProvider);
    setTestResult(null);
    setSaveNotice(null);
    setDemoNotice(null);
    void getCurrentUserEmail().then(setUserEmail);
  }, [isOpen]);

  useEffect(() => {
    if (!configQuery.data) return;
    const cfg = configQuery.data;
    setAiMode(cfg.ai_mode);
    setUiLocale(cfg.ui_locale);
    setEmbeddingProvider(
      cfg.embedding_provider === "openai_compatible" ? "openai_compatible" : "local_hash",
    );
    const byok = loadByokConfig();
    if (!byok.model && cfg.llm_model) {
      setModel(cfg.llm_model);
    }
    if (cfg.llm_provider && !byok.apiKey) {
      setProvider(normalizeCloudProvider(cfg.llm_provider));
    }
  }, [configQuery.data]);

  const activeProviderMeta = useMemo(
    () => CLOUD_PROVIDERS[provider] ?? CLOUD_PROVIDERS.gemini,
    [provider],
  );

  const filteredModels = useMemo(() => {
    const models = testResult?.available_models ?? [];
    const q = modelFilter.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) => m.toLowerCase().includes(q));
  }, [testResult?.available_models, modelFilter]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const resolvedModel = model.trim() || activeProviderMeta.defaultModel;
      saveByokConfig({
        aiMode,
        provider,
        model: resolvedModel,
        apiKey: apiKey.trim(),
        embeddingProvider,
        sessionOnlyKey,
      });
      return apiClient.patchConfig({
        ai_mode: aiMode,
        ui_locale: uiLocale,
        llm_provider: provider,
        llm_model: resolvedModel,
        embedding_provider: embeddingProvider,
      });
    },
    onSuccess: (updated) => {
      setLocale(updated.ui_locale);
      setSaveNotice(t("settings.savedNotice"));
      void queryClient.invalidateQueries({ queryKey: ["config"] });
      void queryClient.invalidateQueries({ queryKey: ["capabilities"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
    },
  });

  const testMutation = useMutation({
    mutationFn: () => {
      const resolvedModel = model.trim() || activeProviderMeta.defaultModel;
      saveByokConfig({
        aiMode,
        provider,
        model: resolvedModel,
        apiKey: apiKey.trim(),
        embeddingProvider,
        sessionOnlyKey,
      });
      return apiClient.testConfigConnection({
        llm_provider: provider,
        llm_model: resolvedModel,
        llm_api_key: apiKey.trim() || null,
      });
    },
    onSuccess: (result) => {
      setTestResult(result);
    },
  });

  const demoMutation = useMutation({
    mutationFn: () => apiClient.seedDemoWorkspace(),
    onSuccess: (res) => {
      setDemoNotice(
        t("settings.demoResult", {
          project: res.project_name,
          papers: res.papers_created,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["papers"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["usage-quota"] });
      void queryClient.invalidateQueries({ queryKey: ["graph"] });
    },
  });

  if (!isOpen) return null;

  const onClose = () => setSettingsOpen(false);

  const handleProviderChange = (nextId: CloudProviderId) => {
    setProvider(nextId);
    const meta = CLOUD_PROVIDERS[nextId];
    if (meta) {
      setModel(meta.defaultModel);
    }
    setTestResult(null);
  };

  const handleClearKey = () => {
    clearByokApiKey();
    setApiKey("");
    setTestResult(null);
    setSaveNotice(t("byok.keyCleared"));
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOutUser();
      window.location.reload();
    } finally {
      setSigningOut(false);
    }
  };

  const usage = usageQuery.data;
  const paperPct = usage
    ? Math.min(100, Math.round((usage.paper_count / Math.max(1, usage.max_papers)) * 100))
    : 0;
  const storageUsedMb = usage ? usage.storage_used_bytes / (1024 * 1024) : 0;
  const storageMaxMb = usage ? usage.max_storage_bytes / (1024 * 1024) : 1;
  const storagePct = usage
    ? Math.min(100, Math.round((usage.storage_used_bytes / Math.max(1, usage.max_storage_bytes)) * 100))
    : 0;
  const maxUploadMb = usage
    ? Math.max(1, Math.round(usage.max_pdf_upload_bytes / (1024 * 1024)))
    : 25;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#d9cebc] bg-[#faf7f2] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#e4dacb] bg-[#f4eee4] px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-[#231d16]">{t("settings.title")}</h2>
            <p className="text-xs text-[#6e604f]">{t("settings.webSubtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-lg p-1.5 text-[#6e604f] transition hover:bg-[#e7decb] hover:text-[#231d16]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex gap-2 border-b border-[#e4dacb] bg-[#f7f2ea] px-5 py-2">
          <button
            type="button"
            onClick={() => setActiveTab("ai")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "ai"
                ? "bg-[#935711] text-white shadow-sm"
                : "text-[#5f5242] hover:bg-[#ebe2d3]"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            {t("settings.tab.ai")}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("account")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "account"
                ? "bg-[#935711] text-white shadow-sm"
                : "text-[#5f5242] hover:bg-[#ebe2d3]"
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            {t("settings.tab.account")}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm text-[#2a2219]">
          {activeTab === "ai" ? (
            <>
              {/* AI Mode & UI Language */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#6b5d4d]">
                    {t("settings.aiMode")}
                  </span>
                  <select
                    value={aiMode}
                    onChange={(e) => setAiMode(e.target.value as AiMode)}
                    className="w-full rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="ai">{t("settings.aiMode.ai")}</option>
                    <option value="library_only">{t("settings.aiMode.libraryOnly")}</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#6b5d4d]">
                    {t("settings.uiLanguage")}
                  </span>
                  <select
                    value={uiLocale}
                    onChange={(e) => setUiLocale(e.target.value as UiLocale)}
                    className="w-full rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="en">English</option>
                    <option value="tr">Türkçe</option>
                  </select>
                </label>
              </div>

              {/* Cloud Provider & BYOK */}
              <div className="space-y-3 rounded-xl border border-[#dfd4c1] bg-white/80 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-[#935711]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                      {t("byok.sectionTitle")}
                    </h3>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                    <ShieldCheck className="h-3 w-3" />
                    {t("byok.browserOnlyBadge")}
                  </span>
                </div>

                <p className="text-xs leading-relaxed text-[#6b5d4d]">
                  {t("byok.browserOnlyNotice")}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[#4f4234]">
                      {t("settings.provider")}
                    </span>
                    <select
                      value={provider}
                      onChange={(e) => handleProviderChange(e.target.value as CloudProviderId)}
                      disabled={aiMode === "library_only"}
                      className="w-full rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none disabled:opacity-50"
                    >
                      {PROVIDER_LIST.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[#4f4234]">
                      {t("settings.model")}
                    </span>
                    <input
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      disabled={aiMode === "library_only"}
                      placeholder={activeProviderMeta.defaultModel}
                      className="w-full rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none disabled:opacity-50"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[#6b5d4d]">
                    {t("settings.endpointAllowlist")}
                  </span>
                  <div className="rounded-lg border border-[#e6dccb] bg-[#f7f2ea] px-3 py-1.5 font-mono text-[11px] text-[#5c4f3f]">
                    {activeProviderMeta.baseUrl}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="web-byok-api-key" className="text-xs font-medium text-[#4f4234]">
                      {t("settings.apiKey")}
                    </label>
                    <a
                      href={PROVIDER_DOCS_URLS[provider]}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-medium text-[#935711] underline hover:text-[#74420a]"
                    >
                      {t("byok.getKeyLink")}
                    </a>
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="web-byok-api-key"
                      type="password"
                      autoComplete="off"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      disabled={aiMode === "library_only"}
                      placeholder={t("byok.apiKeyPlaceholder")}
                      className="flex-1 rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={handleClearKey}
                      disabled={!apiKey}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#d6c9b4] bg-[#f7f2ea] px-3 py-2 text-xs font-medium text-[#6b4226] transition hover:bg-[#efe5d5] disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("settings.clearKeyBtn")}
                    </button>
                  </div>
                  <label className="flex items-start gap-2 pt-1 text-[11px] text-[#5c4f3f]">
                    <input
                      type="checkbox"
                      checked={sessionOnlyKey}
                      onChange={(e) => setSessionOnlyKey(e.target.checked)}
                      className="mt-0.5 rounded border-[#cbbba1] text-[#935711] focus:ring-[#935711]"
                    />
                    <span>
                      <span className="font-medium text-[#3b3024]">{t("byok.sessionOnlyLabel")}</span>
                      <span className="block text-[#6b5d4d]">{t("byok.sessionOnlyHint")}</span>
                    </span>
                  </label>
                </div>

                {/* Test Connection */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => testMutation.mutate()}
                    disabled={testMutation.isPending || aiMode === "library_only"}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#cbbba1] bg-[#f4eee4] px-3 py-1.5 text-xs font-medium text-[#3b3024] transition hover:bg-[#eae0cf] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${testMutation.isPending ? "animate-spin" : ""}`}
                    />
                    {testMutation.isPending ? t("settings.testing") : t("settings.testConnection")}
                  </button>

                  {testResult && (
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        testResult.ok ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      {testResult.message}
                    </span>
                  )}
                </div>

                {testResult && testResult.available_models.length > 0 && (
                  <div className="space-y-2 border-t border-[#ece2d2] pt-2.5">
                    <input
                      type="text"
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value)}
                      placeholder={t("settings.filterModels")}
                      className="w-full rounded-lg border border-[#dfd4c1] bg-[#faf7f2] px-2.5 py-1.5 text-xs text-[#231d16]"
                    />
                    <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                      {filteredModels.slice(0, 40).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setModel(m)}
                          className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                            model === m
                              ? "border-[#935711] bg-[#935711] text-white"
                              : "border-[#dfd4c1] bg-[#f7f2ea] text-[#4f4234] hover:bg-[#ebe1d0]"
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Embeddings */}
              <div className="rounded-xl border border-[#dfd4c1] bg-white/70 p-4">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4f4234]">
                    {t("settings.embeddingProvider")}
                  </span>
                  <select
                    value={embeddingProvider}
                    onChange={(e) =>
                      setEmbeddingProvider(
                        e.target.value === "openai_compatible" ? "openai_compatible" : "local_hash",
                      )
                    }
                    className="w-full rounded-lg border border-[#d6c9b4] bg-white px-3 py-2 text-xs text-[#231d16] focus:border-[#935711] focus:outline-none"
                  >
                    <option value="local_hash">{t("settings.embedding.localHash")}</option>
                    <option value="openai_compatible">{t("settings.embedding.cloud")}</option>
                  </select>
                </label>
              </div>

              {/* Quick actions */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setTutorialOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#c99b63] bg-[#fdf4e7] px-3 py-1.5 text-xs font-semibold text-[#7a460c] hover:bg-[#f7e7cf]"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[#935711]" />
                  {t("settings.openTutorial")}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setOnboardingOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-white px-3 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#f2ebe0]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#935711]" />
                  {t("settings.openWizard")}
                </button>

                <button
                  type="button"
                  onClick={() => demoMutation.mutate()}
                  disabled={demoMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-white px-3 py-1.5 text-xs font-medium text-[#3b3024] hover:bg-[#f2ebe0] disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5 text-[#935711]" />
                  {demoMutation.isPending ? t("settings.seedingDemo") : t("settings.seedDemo")}
                </button>

                {demoNotice && <span className="text-xs text-emerald-700">{demoNotice}</span>}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Account Card */}
              <div className="space-y-3 rounded-xl border border-[#dfd4c1] bg-white/80 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#6b5d4d]">
                      {t("auth.signedInAs")}
                    </p>
                    <p className="mt-0.5 text-sm font-medium text-[#231d16]">
                      {isDevAuthMode()
                        ? t("auth.devModeLabel")
                        : userEmail ?? t("auth.anonymousUser")}
                    </p>
                  </div>

                  {!isDevAuthMode() && (
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      disabled={signingOut}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {t("auth.signOut")}
                    </button>
                  )}
                </div>
              </div>

              {/* Usage & Quota */}
              <div className="space-y-3 rounded-xl border border-[#dfd4c1] bg-white/80 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                  {t("settings.quotaTitle")}
                </h3>

                {usage ? (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1 flex justify-between text-xs text-[#4f4234]">
                        <span>{t("settings.quotaPapers")}</span>
                        <span className="font-mono">
                          {usage.paper_count} / {usage.max_papers}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[#e9dfd0]">
                        <div
                          className="h-full rounded-full bg-[#935711] transition-all"
                          style={{ width: `${paperPct}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 flex justify-between text-xs text-[#4f4234]">
                        <span>{t("settings.quotaStorage")}</span>
                        <span className="font-mono">
                          {storageUsedMb.toFixed(1)} MB / {storageMaxMb.toFixed(0)} MB
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[#e9dfd0]">
                        <div
                          className="h-full rounded-full bg-[#2e6f5b] transition-all"
                          style={{ width: `${storagePct}%` }}
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-[#6b5d4d]">
                      {t("settings.quotaMaxUpload", { maxMb: maxUploadMb })}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-[#6b5d4d]">{t("common.loading")}</p>
                )}
              </div>

              {/* Tutorial & Help Card */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dfd4c1] bg-white/80 p-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4f4234]">
                    {t("settings.tutorialHelpTitle")}
                  </h3>
                  <p className="mt-1 text-xs text-[#6b5d4d]">
                    {t("settings.tutorialHelpDesc")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setTutorialOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#c99b63] bg-[#fdf4e7] px-3 py-1.5 text-xs font-semibold text-[#7a460c] hover:bg-[#f7e7cf]"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[#935711]" />
                  {t("settings.openTutorial")}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#e4dacb] bg-[#f4eee4] px-5 py-3">
          <div className="text-xs text-emerald-700">
            {saveNotice ?? (saveMutation.isError ? (saveMutation.error as Error).message : "")}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#d6c9b4] bg-white px-3.5 py-1.5 text-xs font-medium text-[#4f4234] hover:bg-[#f2ebe0]"
            >
              {t("common.close")}
            </button>
            {activeTab === "ai" && (
              <button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="rounded-lg bg-[#935711] px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#7a460c] disabled:opacity-50"
              >
                {saveMutation.isPending ? t("settings.saving") : t("common.save")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
