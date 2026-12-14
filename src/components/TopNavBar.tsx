import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BookOpenCheck,
  FileText,
  GitFork,
  HelpCircle,
  LayoutDashboard,
  Maximize2,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  Table2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n, type TranslationKey } from "@/i18n";
import { useWorkspaceStore, type WorkspaceTabId } from "@/stores/useWorkspaceStore";
import type { UiLocale } from "@/types/contracts";
import { isTauriDesktop, openExternalUrl } from "@/utils/nativeDialog";
import { checkNativeUpdate, type NativeUpdateProgress } from "@/utils/updater";
import { APP_VERSION } from "@/version";

const TABS: Array<{ id: WorkspaceTabId; labelKey: TranslationKey; icon: typeof Table2 }> = [
  { id: "overview", labelKey: "nav.tab.overview", icon: LayoutDashboard },
  { id: "graph", labelKey: "nav.tab.graph", icon: GitFork },
  { id: "matrix", labelKey: "nav.tab.matrix", icon: Table2 },
  { id: "draft", labelKey: "nav.tab.draft", icon: FileText },
];

export function TopNavBar() {
  const { t, locale, setLocale } = useI18n();
  const queryClient = useQueryClient();
  const activeTab = useWorkspaceStore((s) => s.activeTab);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const isSidebarCollapsed = useWorkspaceStore((s) => s.isSidebarCollapsed);
  const setSidebarCollapsed = useWorkspaceStore((s) => s.setSidebarCollapsed);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const setShortcutsModalOpen = useWorkspaceStore((s) => s.setShortcutsModalOpen);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const toggleZenMode = useWorkspaceStore((s) => s.toggleZenMode);
  const toggleChatDrawer = useWorkspaceStore((s) => s.toggleChatDrawer);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [updateProgress, setUpdateProgress] = useState<NativeUpdateProgress | null>(null);

  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: () => apiClient.getHealth(),
    refetchInterval: 30_000,
  });

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    staleTime: 60_000,
  });

  const updateQuery = useQuery({
    queryKey: ["update-check"],
    queryFn: () => apiClient.checkForUpdates(),
    staleTime: Infinity,
    retry: false,
  });

  const nativeUpdateQuery = useQuery({
    queryKey: ["native-update-check"],
    queryFn: () => checkNativeUpdate(),
    enabled: isTauriDesktop(),
    staleTime: Infinity,
    retry: false,
  });

  // İlk açılışta localStorage seçimi yoksa backend config'teki ui_locale ile hizala
  useEffect(() => {
    if (configQuery.data?.ui_locale) {
      let saved: string | null = null;
      if (typeof window !== "undefined") {
        try {
          saved = window.localStorage?.getItem?.("academic_research_ide.locale") ?? null;
        } catch {
          saved = null;
        }
      }
      if (!saved && configQuery.data.ui_locale !== locale) {
        setLocale(configQuery.data.ui_locale);
      }
    }
  }, [configQuery.data?.ui_locale, locale, setLocale]);

  const handleToggleLocale = (next: UiLocale) => {
    if (next === locale) return;
    setLocale(next);
    void apiClient
      .patchConfig({ ui_locale: next })
      .then((updated) => {
        queryClient.setQueryData(["config"], updated);
      })
      .catch(() => {
        // Offline veya test ortamında sessizce yerel tercihi koru
      });
    void queryClient.invalidateQueries({ queryKey: ["graph"] });
    void queryClient.invalidateQueries({ queryKey: ["draft-audits"] });
  };

  const health = healthQuery.data;
  const isHealthy = health?.status === "ok" && health.sqlite_ok && health.lancedb_ok;
  const errorMsg =
    healthQuery.error instanceof ApiClientError
      ? `${healthQuery.error.error_code}: ${healthQuery.error.message}`
      : healthQuery.isError
        ? t("nav.backendOffline")
        : null;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-slate-200 bg-white px-3 shadow-[0_1px_2px_rgba(56,47,37,0.04)]">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setSidebarCollapsed(!isSidebarCollapsed)}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50/70 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          title={isSidebarCollapsed ? t("nav.toggleSidebarOpen") : t("nav.toggleSidebarClose")}
          aria-label={isSidebarCollapsed ? t("nav.toggleSidebarOpen") : t("nav.toggleSidebarClose")}
        >
          {isSidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>

        <div className="flex shrink-0 items-center gap-1.5 pr-0.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
            <BookOpenCheck className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="hidden font-academic text-sm font-semibold tracking-tight text-slate-900 xl:inline">
              {t("app.title")}
            </span>
            <span
              className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-indigo-700"
              title={t("app.versionTooltip", { ui: APP_VERSION, api: health?.version ?? "—" })}
            >
              v{APP_VERSION}
            </span>
            {(nativeUpdateQuery.data ||
              (updateQuery.data?.update_available && updateQuery.data.latest_version)) && (
              <button
                type="button"
                disabled={updateProgress !== null}
                onClick={() => {
                  const nativeHandle = nativeUpdateQuery.data;
                  const fallbackUrl =
                    updateQuery.data?.download_url ??
                    updateQuery.data?.release_url ??
                    "https://github.com/ArdaTkn/academic-research-ide/releases/latest";
                  if (nativeHandle) {
                    void nativeHandle.install(setUpdateProgress).catch(() => {
                      setUpdateProgress(null);
                      pushToast("error", t("update.installFailed"));
                      void openExternalUrl(fallbackUrl);
                    });
                  } else {
                    void openExternalUrl(fallbackUrl);
                  }
                }}
                title={
                  nativeUpdateQuery.data
                    ? t("update.autoTooltip", { version: nativeUpdateQuery.data.version })
                    : t("update.badgeTooltip", { version: updateQuery.data?.latest_version ?? "" })
                }
                className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold leading-none text-amber-900 transition hover:bg-amber-200 disabled:opacity-70"
              >
                {updateProgress
                  ? updateProgress.phase === "installing" || updateProgress.percent === null
                    ? t("update.installing")
                    : t("update.downloadingPct", { pct: updateProgress.percent })
                  : t("update.badge", {
                      version:
                        nativeUpdateQuery.data?.version ?? updateQuery.data?.latest_version ?? "",
                    })}
              </button>
            )}
          </div>
        </div>

        <nav
          className="flex min-w-0 items-center gap-0.5 rounded-lg border border-slate-200/80 bg-slate-100/90 p-0.5"
          aria-label={t("nav.modulesAria")}
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[135px] truncate xl:max-w-none">{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={toggleChatDrawer}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 text-xs font-medium text-indigo-800 transition hover:bg-indigo-100"
          title={t("qa.title")}
          aria-label={t("qa.button")}
        >
          <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden lg:inline">{t("qa.button")}</span>
        </button>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50/80 px-2 text-xs text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          title={t("cmd.trigger")}
          aria-label={t("cmd.trigger")}
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <kbd className="rounded border border-slate-200 bg-white px-1 py-0.5 font-mono text-[10px] leading-none text-slate-500">
            ⌘K
          </kbd>
        </button>

        {healthQuery.isLoading ? (
          <span
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2 text-xs text-slate-600"
            title={t("nav.connecting")}
          >
            <Activity className="h-3.5 w-3.5 animate-pulse text-slate-400" />
            <span className="hidden 2xl:inline">{t("nav.connecting")}</span>
          </span>
        ) : isHealthy && health ? (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs text-emerald-800 transition hover:bg-emerald-100"
            title={`${t("nav.backendHealthyTooltip", { provider: health.active_llm_provider })} · ${health.active_llm_model}`}
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="hidden max-w-[120px] truncate text-[11px] font-medium sm:inline">
              {configQuery.data?.ai_mode === "library_only"
                ? t("nav.modeLibrary")
                : health.active_llm_model}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void healthQuery.refetch()}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-800 hover:bg-rose-100"
            title={errorMsg ?? t("nav.retryConnection")}
            aria-label={errorMsg ?? t("nav.backendOffline")}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
            <span className="hidden max-w-[100px] truncate 2xl:inline">{errorMsg ?? t("nav.backendOffline")}</span>
            <RefreshCw className="h-3 w-3 shrink-0" />
          </button>
        )}

        {/* EN / TR Dil Seçici */}
        <div
          className="inline-flex h-8 shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-[10px] font-semibold"
          title={t("nav.switchLanguageTooltip")}
          role="group"
          aria-label={t("settings.uiLanguage")}
        >
          {(["en", "tr"] as const).map((code) => {
            const active = locale === code;
            return (
              <button
                key={code}
                type="button"
                onClick={() => handleToggleLocale(code)}
                className={`rounded-md px-1.5 py-0.5 uppercase transition ${
                  active ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {code}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={toggleZenMode}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          title={t("layout.zenMode")}
          aria-label={t("layout.zenMode")}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setShortcutsModalOpen(true)}
          aria-label={t("shortcuts.buttonTitle")}
          title={t("shortcuts.buttonTitle")}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label={t("nav.modelSettings")}
          title={t("nav.modelSettings")}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{t("nav.modelSettings")}</span>
        </button>
      </div>
    </header>
  );
}
