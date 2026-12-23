import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpenCheck,
  FileText,
  GitFork,
  Globe,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Maximize2,
  MessageSquareText,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Table2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n, type TranslationKey } from "@/i18n";
import { CLOUD_PROVIDERS, loadByokConfig } from "@/lib/byok";
import { isDevAuthMode, signOutUser, supabase } from "@/lib/supabase";
import { useWorkspaceStore, type WorkspaceTabId } from "@/stores/useWorkspaceStore";
import type { UiLocale } from "@/types/contracts";
import { APP_VERSION } from "@/version";

const TABS: Array<{ id: WorkspaceTabId; labelKey: TranslationKey; icon: typeof Table2 }> = [
  { id: "overview", labelKey: "nav.tab.overview", icon: LayoutDashboard },
  { id: "autopilot", labelKey: "nav.tab.autopilot", icon: Sparkles },
  { id: "graph", labelKey: "nav.tab.graph", icon: GitFork },
  { id: "matrix", labelKey: "nav.tab.matrix", icon: Table2 },
  { id: "draft", labelKey: "nav.tab.draft", icon: FileText },
  { id: "publishing", labelKey: "nav.tab.publishing", icon: Globe },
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

  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!moreRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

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
        // Keep local preference on transient error
      });
    void queryClient.invalidateQueries({ queryKey: ["graph"] });
    void queryClient.invalidateQueries({ queryKey: ["draft-audits"] });
  };

  const health = healthQuery.data;
  const isHealthy = Boolean(health?.status === "ok" && health.db_ok && health.vector_ok);
  const errorMsg =
    healthQuery.error instanceof ApiClientError
      ? `${healthQuery.error.error_code}: ${healthQuery.error.message}`
      : healthQuery.isError
        ? t("nav.backendOffline")
        : null;

  const byok = loadByokConfig();
  const effectiveAiMode = configQuery.data?.ai_mode ?? byok.aiMode;
  const providerLabel = CLOUD_PROVIDERS[byok.provider].label;
  const modelLabel =
    byok.model || configQuery.data?.llm_model || CLOUD_PROVIDERS[byok.provider].defaultModel;
  const showSignOut = Boolean(supabase && !isDevAuthMode());

  const statusDotClass = healthQuery.isLoading
    ? "bg-amber-400 animate-pulse"
    : isHealthy
      ? "bg-emerald-500"
      : "bg-rose-500";

  const statusTooltip = healthQuery.isLoading
    ? t("nav.connecting")
    : isHealthy
      ? `${t("nav.backendHealthyTooltip", { provider: providerLabel })} · ${modelLabel}`
      : errorMsg ?? t("nav.statusOffline");

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 overflow-hidden border-b border-[#e2d7c5] bg-[#fdfbf7] px-4 shadow-[0_1px_2px_rgba(56,47,37,0.04)]">
        {/* Left: Sidebar toggle + Brand */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!isSidebarCollapsed)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#dfd4c1] bg-white text-[#5f5242] transition hover:bg-[#f4eee4] hover:text-[#231d16]"
            title={isSidebarCollapsed ? t("nav.toggleSidebarOpen") : t("nav.toggleSidebarClose")}
            aria-label={
              isSidebarCollapsed ? t("nav.toggleSidebarOpen") : t("nav.toggleSidebarClose")
            }
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#935711] text-white shadow-xs">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <span className="hidden whitespace-nowrap font-academic text-sm font-semibold tracking-tight text-[#231d16] 2xl:inline">
              {t("app.title")}
            </span>
            <span
              className="rounded-md border border-[#e0d4be] bg-[#f5efe5] px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[#7a4b12]"
              title={t("app.versionTooltip", { ui: APP_VERSION, api: health?.version ?? "—" })}
            >
              v{APP_VERSION}
            </span>
          </div>
        </div>

        {/* Center: Clean segmented 5-tab nav */}
        <nav
          className="flex min-w-0 items-center gap-1 rounded-xl border border-[#e2d7c5] bg-[#f1eadf] p-1"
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
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] transition ${
                  active
                    ? "bg-white font-semibold text-[#935711] shadow-xs"
                    : "font-medium text-[#5a4d3e] hover:bg-[#e7decf]/70 hover:text-[#231d16]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Concise action cluster (max 5 clean controls) */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggleChatDrawer}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#dfd4c1] bg-[#f6efe3] px-2.5 text-xs font-medium text-[#6f4412] transition hover:bg-[#ece1cf]"
            title={t("qa.title")}
            aria-label={t("qa.button")}
          >
            <MessageSquareText className="h-4 w-4 shrink-0" />
            <span className="hidden 2xl:inline">{t("qa.button")}</span>
          </button>

          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#dfd4c1] bg-white text-[#5f5242] transition hover:bg-[#f4eee4] hover:text-[#231d16]"
            title={`${t("cmd.trigger")} (⌘K)`}
            aria-label={t("cmd.trigger")}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={t("nav.modelSettings")}
            title={statusTooltip}
            className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#dfd4c1] bg-white px-2.5 text-xs font-medium text-[#3b3024] transition hover:bg-[#f4eee4]"
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
            <Settings className="h-4 w-4 shrink-0 text-[#6e5e4b]" />
            <span className="hidden xl:inline">
              {effectiveAiMode === "library_only" ? t("nav.modeLibrary") : "AI"}
            </span>
          </button>

          <div
            className="inline-flex h-9 shrink-0 items-center rounded-lg border border-[#dfd4c1] bg-[#f1eadf] p-0.5 text-[11px] font-semibold"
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
                  className={`rounded-md px-2 py-1 uppercase transition ${
                    active
                      ? "bg-white text-[#935711] shadow-2xs"
                      : "text-[#6e5e4b] hover:text-[#231d16]"
                  }`}
                >
                  {code}
                </button>
              );
            })}
          </div>

          <div ref={moreRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-label={t("nav.moreMenu")}
              title={t("nav.moreMenu")}
              aria-expanded={moreOpen}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition ${
                moreOpen
                  ? "border-[#935711] bg-[#f4eee4] text-[#935711]"
                  : "border-[#dfd4c1] bg-white text-[#5f5242] hover:bg-[#f4eee4] hover:text-[#231d16]"
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Dropdown rendered outside overflow-hidden header so it is never clipped */}
      {moreOpen && (
        <div
          ref={menuRef}
          role="menu"
          className="fixed right-4 top-[58px] z-50 w-64 rounded-xl border border-[#dfd4c1] bg-[#fdfbf7] p-1.5 text-xs text-[#2a2219] shadow-xl"
        >
          <div className="mb-1 rounded-lg border border-[#eae0cf] bg-[#f6f0e6] px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {isHealthy ? (
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                )}
                <span>
                  {healthQuery.isLoading
                    ? t("nav.connecting")
                    : isHealthy
                      ? t("nav.statusOnline")
                      : t("nav.statusOffline")}
                </span>
              </span>
              {!isHealthy && !healthQuery.isLoading && (
                <button
                  type="button"
                  onClick={() => void healthQuery.refetch()}
                  className="inline-flex items-center gap-1 rounded border border-[#d6c9b4] bg-white px-1.5 py-0.5 text-[10px] font-medium hover:bg-[#f1eadf]"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  Retry
                </button>
              )}
            </div>
            <p className="mt-1 truncate font-mono text-[10px] text-[#6b5d4d]">
              {effectiveAiMode === "library_only"
                ? t("nav.modeLibrary")
                : `${providerLabel} · ${modelLabel}`}
            </p>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreOpen(false);
              toggleZenMode();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium hover:bg-[#f1eadf]"
          >
            <Maximize2 className="h-3.5 w-3.5 text-[#6e5e4b]" />
            <span>{t("layout.zenMode")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreOpen(false);
              setShortcutsModalOpen(true);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium hover:bg-[#f1eadf]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#6e5e4b]" />
            <span>{t("shortcuts.buttonTitle")}</span>
          </button>

          {showSignOut && (
            <>
              <div className="my-1 border-t border-[#e8decb]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  void signOutUser();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-rose-700 hover:bg-rose-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t("auth.signOut")}</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
