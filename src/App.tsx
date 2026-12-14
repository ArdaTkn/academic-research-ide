import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Minimize2 } from "lucide-react";
import { apiClient } from "@/api/client";
import { CommandPalette } from "@/components/CommandPalette";
import { LiteratureChatDrawer } from "@/components/LiteratureChatDrawer";
import { OnboardingWizardModal } from "@/components/OnboardingWizardModal";
import { PaperDetailDrawer } from "@/components/PaperDetailDrawer";
import { PdfReaderPanel } from "@/components/PdfReaderPanel";
import { PrismaSummaryModal } from "@/components/PrismaSummaryModal";
import { ProjectManagerModal } from "@/components/ProjectManagerModal";
import { ResizeHandle } from "@/components/ResizeHandle";
import { SettingsModal } from "@/components/SettingsModal";
import { ShortcutsModal } from "@/components/ShortcutsModal";
import { StartupReadinessGate } from "@/components/StartupReadinessGate";
import { ToastContainer } from "@/components/ToastContainer";
import { TopNavBar } from "@/components/TopNavBar";
import { DashboardTab } from "@/features/dashboard/DashboardTab";
import { DraftCriticTab } from "@/features/draft-critic/DraftCriticTab";
import { GraphMapTab } from "@/features/graph-map/GraphMapTab";
import { IngestionSidebar } from "@/features/ingestion/IngestionSidebar";
import { ScaleMatrixTab } from "@/features/scale-matrix/ScaleMatrixTab";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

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
            {activeTab === "overview" && <DashboardTab />}
            {activeTab === "matrix" && <ScaleMatrixTab />}
            {activeTab === "graph" && <GraphMapTab />}
            {activeTab === "draft" && <DraftCriticTab />}
          </main>

          {pdfViewer && (
            <ResizeHandle
              side="right"
              ariaLabel={t("layout.resizePdf")}
              onResize={(dx) => setPdfPanelWidth(pdfPanelWidth + dx)}
              onReset={() => setPdfPanelWidth(380)}
            />
          )}
          <PdfReaderPanel />
        </div>

        <PaperDetailDrawer />
        <LiteratureChatDrawer />
        <SettingsModal />
        <ProjectManagerModal />
        <PrismaSummaryModal />
        <OnboardingWizardModal />
        <ShortcutsModal />
        <CommandPalette />
        <ToastContainer />
      </div>
    </StartupReadinessGate>
  );
}
