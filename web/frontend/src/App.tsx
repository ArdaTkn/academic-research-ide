import { useQuery } from "@tanstack/react-query";
import { Suspense, lazy, useEffect, useRef } from "react";
import { Minimize2 } from "lucide-react";
import { apiClient } from "@/api/client";
import { AuthGate } from "@/components/AuthGate";
import { ResizeHandle } from "@/components/ResizeHandle";
import { StartupReadinessGate } from "@/components/StartupReadinessGate";
import { ToastContainer } from "@/components/ToastContainer";
import { TopNavBar } from "@/components/TopNavBar";
import { IngestionSidebar } from "@/features/ingestion/IngestionSidebar";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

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

export default function App() {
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
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const isShortcutsModalOpen = useWorkspaceStore((s) => s.isShortcutsModalOpen);
  const setShortcutsModalOpen = useWorkspaceStore((s) => s.setShortcutsModalOpen);
  const autoOpenedOnboardingRef = useRef(false);

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (
      configQuery.data &&
      configQuery.data.onboarding_completed === false &&
      !autoOpenedOnboardingRef.current
    ) {
      autoOpenedOnboardingRef.current = true;
      setOnboardingOpen(true);
    }
  }, [configQuery.data, setOnboardingOpen]);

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
      if (e.key === "Escape" && isZenMode && !isCommandPaletteOpen && !isSettingsOpen && !isOnboardingOpen && !isShortcutsModalOpen) {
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
    isZenMode,
    setActiveTab,
    setCommandPaletteOpen,
    setShortcutsModalOpen,
    setZenMode,
    toggleZenMode,
  ]);

  const showSidebar = !isSidebarCollapsed && !isZenMode;

  return (
    <AuthGate>
      <StartupReadinessGate>
      <div className="relative flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-50 text-slate-900">
        {!isZenMode && <TopNavBar />}

        {isZenMode && (
          <button
            type="button"
            onClick={() => setZenMode(false)}
            className="fixed right-4 top-3 z-40 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-md transition hover:bg-slate-50"
          >
            <Minimize2 className="h-3.5 w-3.5 text-indigo-600" />
            <span>{t("layout.exitZenMode")}</span>
          </button>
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
                  {t("startup.waiting")}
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
          <ShortcutsModal />
          <CommandPalette />
        </Suspense>
        <ToastContainer />
      </div>
    </StartupReadinessGate>
    </AuthGate>
  );
}
