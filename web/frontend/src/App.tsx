import { Suspense, lazy, useEffect, useRef } from "react";
import { Minimize2 } from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { ResizeHandle } from "@/components/ResizeHandle";
import { StartupReadinessGate } from "@/components/StartupReadinessGate";
import { ToastContainer } from "@/components/ToastContainer";
import { TopNavBar } from "@/components/TopNavBar";
import { hasSeenTutorial } from "@/components/TutorialModal";
import { IngestionSidebar } from "@/features/ingestion/IngestionSidebar";
import { useI18n, type TranslationKey } from "@/i18n";
import { getCurrentUserEmail } from "@/lib/supabase";
import { useWorkspaceStore, type WorkspaceTabId } from "@/stores/useWorkspaceStore";

const TAB_LABEL_KEYS: Record<WorkspaceTabId, TranslationKey> = {
  overview: "nav.tab.overview",
  autopilot: "nav.tab.autopilot",
  graph: "nav.tab.graph",
  matrix: "nav.tab.matrix",
  draft: "nav.tab.draft",
  publishing: "nav.tab.publishing",
};

const DashboardTab = lazy(() =>
  import("@/features/dashboard/DashboardTab").then((m) => ({ default: m.DashboardTab })),
);
const DraftCriticTab = lazy(() =>
  import("@/features/draft-critic/DraftCriticTab").then((m) => ({ default: m.DraftCriticTab })),
);
const GraphMapTab = lazy(() =>
  import("@/features/graph-map/GraphMapTab").then((m) => ({ default: m.GraphMapTab })),
);
const ScaleMatrixTab = lazy(() =>
  import("@/features/scale-matrix/ScaleMatrixTab").then((m) => ({ default: m.ScaleMatrixTab })),
);
const PublishingHubTab = lazy(() =>
  import("@/features/publishing/PublishingHubTab").then((m) => ({ default: m.PublishingHubTab })),
);
const AutopilotTab = lazy(() =>
  import("@/features/autopilot/AutopilotTab").then((m) => ({ default: m.AutopilotTab })),
);
const CommandPalette = lazy(() =>
  import("@/components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const LiteratureChatDrawer = lazy(() =>
  import("@/components/LiteratureChatDrawer").then((m) => ({ default: m.LiteratureChatDrawer })),
);
const OnboardingWizardModal = lazy(() =>
  import("@/components/OnboardingWizardModal").then((m) => ({ default: m.OnboardingWizardModal })),
);
const TutorialModal = lazy(() =>
  import("@/components/TutorialModal").then((m) => ({ default: m.TutorialModal })),
);
const PaperDetailDrawer = lazy(() =>
  import("@/components/PaperDetailDrawer").then((m) => ({ default: m.PaperDetailDrawer })),
);
const PdfReaderPanel = lazy(() =>
  import("@/components/PdfReaderPanel").then((m) => ({ default: m.PdfReaderPanel })),
);
const PrismaSummaryModal = lazy(() =>
  import("@/components/PrismaSummaryModal").then((m) => ({ default: m.PrismaSummaryModal })),
);
const ProjectManagerModal = lazy(() =>
  import("@/components/ProjectManagerModal").then((m) => ({ default: m.ProjectManagerModal })),
);
const SettingsModal = lazy(() =>
  import("@/components/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const ShortcutsModal = lazy(() =>
  import("@/components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal })),
);

function AuthenticatedWorkspace() {
  const { t } = useI18n();
  const activeTab = useWorkspaceStore((s) => s.activeTab);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const isSidebarCollapsed = useWorkspaceStore((s) => s.isSidebarCollapsed);
  const isZenMode = useWorkspaceStore((s) => s.isZenMode);
  const setZenMode = useWorkspaceStore((s) => s.setZenMode);
  const toggleZenMode = useWorkspaceStore((s) => s.toggleZenMode);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const pdfViewer = useWorkspaceStore((s) => s.pdfViewer);
  const pdfPanelWidth = useWorkspaceStore((s) => s.pdfPanelWidth);
  const setPdfPanelWidth = useWorkspaceStore((s) => s.setPdfPanelWidth);
  const isCommandPaletteOpen = useWorkspaceStore((s) => s.isCommandPaletteOpen);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const isSettingsOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const isOnboardingOpen = useWorkspaceStore((s) => s.isOnboardingOpen);
  const isTutorialOpen = useWorkspaceStore((s) => s.isTutorialOpen);
  const setTutorialOpen = useWorkspaceStore((s) => s.setTutorialOpen);
  const isShortcutsModalOpen = useWorkspaceStore((s) => s.isShortcutsModalOpen);
  const setShortcutsModalOpen = useWorkspaceStore((s) => s.setShortcutsModalOpen);
  const autoOpenedTutorialRef = useRef(false);

  useEffect(() => {
    if (autoOpenedTutorialRef.current) return;
    autoOpenedTutorialRef.current = true;
    let cancelled = false;
    void getCurrentUserEmail()
      .then((email) => {
        if (cancelled) return;
        const userKey = email || "dev";
        if (!hasSeenTutorial(userKey)) {
          setTutorialOpen(true);
        }
      })
      .catch(() => {
        if (!cancelled && !hasSeenTutorial("dev")) {
          setTutorialOpen(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setTutorialOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!useWorkspaceStore.getState().isCommandPaletteOpen);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        toggleZenMode();
        return;
      }
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === "1") {
          e.preventDefault();
          setActiveTab("graph");
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          setActiveTab("matrix");
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          setActiveTab("draft");
          return;
        }
        if (e.key === "4") {
          e.preventDefault();
          setActiveTab("overview");
          return;
        }
        if (e.key === "5") {
          e.preventDefault();
          setActiveTab("publishing");
          return;
        }
        if (e.key === "6") {
          e.preventDefault();
          setActiveTab("autopilot");
          return;
        }
      }
      if (!mod && !e.altKey && e.key === "?") {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !target?.isContentEditable) {
          e.preventDefault();
          setShortcutsModalOpen(!useWorkspaceStore.getState().isShortcutsModalOpen);
        }
        return;
      }
      if (
        e.key === "Escape" &&
        isZenMode &&
        !isCommandPaletteOpen &&
        !isSettingsOpen &&
        !isOnboardingOpen &&
        !isTutorialOpen &&
        !isShortcutsModalOpen
      ) {
        setZenMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isCommandPaletteOpen,
    isOnboardingOpen,
    isSettingsOpen,
    isShortcutsModalOpen,
    isTutorialOpen,
    isZenMode,
    setActiveTab,
    setCommandPaletteOpen,
    setShortcutsModalOpen,
    setZenMode,
    toggleZenMode,
  ]);

  const showSidebar = !isSidebarCollapsed && !isZenMode;

  return (
    <div className="relative flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-50 text-slate-900">
      {isZenMode ? (
        <div
          data-testid="zen-mode-bar"
          className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[#e2d7c5] bg-[#f8f3ea] px-4 text-xs text-[#4a3e31]"
        >
          <div className="flex min-w-0 items-center gap-2 font-medium">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#935711]" />
            <span className="whitespace-nowrap">{t("layout.zenMode")}</span>
            <span className="text-[#9b8a75]">·</span>
            <span className="truncate text-[#6b5d4d]">{t(TAB_LABEL_KEYS[activeTab])}</span>
          </div>
          <button
            type="button"
            onClick={() => setZenMode(false)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#d6c9b4] bg-white px-2.5 py-1 text-xs font-medium text-[#2b241b] shadow-2xs transition hover:bg-[#f1eadf]"
          >
            <Minimize2 className="h-3.5 w-3.5 text-[#935711]" />
            <span>{t("layout.exitZenMode")}</span>
          </button>
        </div>
      ) : (
        <TopNavBar />
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <IngestionSidebar />
        {showSidebar && (
          <ResizeHandle
            side="left"
            ariaLabel={t("layout.resizeSidebar")}
            onResize={(dx) => setSidebarWidth(sidebarWidth + dx)}
            onReset={() => setSidebarWidth(260)}
          />
        )}

        <main className="min-w-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                {t("common.loading")}
              </div>
            }
          >
            {activeTab === "overview" && <DashboardTab />}
            {activeTab === "autopilot" && <AutopilotTab />}
            {activeTab === "matrix" && <ScaleMatrixTab />}
            {activeTab === "graph" && <GraphMapTab />}
            {activeTab === "draft" && <DraftCriticTab />}
            {activeTab === "publishing" && <PublishingHubTab />}
          </Suspense>
        </main>

        {pdfViewer && (
          <ResizeHandle
            side="right"
            ariaLabel={t("layout.resizePdf")}
            onResize={(dx) => setPdfPanelWidth(pdfPanelWidth + dx)}
            onReset={() => setPdfPanelWidth(380)}
          />
        )}
        <Suspense fallback={null}>
          <PdfReaderPanel />
        </Suspense>
      </div>

      <Suspense fallback={null}>
        <PaperDetailDrawer />
        <LiteratureChatDrawer />
        <SettingsModal />
        <ProjectManagerModal />
        <PrismaSummaryModal />
        <OnboardingWizardModal />
        <TutorialModal />
        <ShortcutsModal />
        <CommandPalette />
      </Suspense>
      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <AuthGate>
      <StartupReadinessGate>
        <AuthenticatedWorkspace />
      </StartupReadinessGate>
    </AuthGate>
  );
}
