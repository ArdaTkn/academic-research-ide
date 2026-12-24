import { create } from "zustand";
import type {
  IngestionJob,
  RelationshipDirection,
  ScaleMatrixFilter,
  ScreeningStatus,
  UiLocale,
} from "@/types/contracts";

export const LOCALE_STORAGE_KEY = "academic_research_ide.locale";
export const LAYOUT_STORAGE_KEY = "academic_research_ide.layout";
export const ACTIVE_PROJECT_STORAGE_KEY = "academic_research_ide.active_project";

export type EditorFont = "sans" | "serif";
export type DraftViewMode = "edit" | "split" | "preview";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  tone: "info" | "success" | "error";
  message: string;
  action?: ToastAction;
}

interface PersistedLayoutPrefs {
  sidebarWidth: number;
  pdfPanelWidth: number;
  graphInspectorWidth: number;
  auditDrawerWidth: number;
  editorFont: EditorFont;
  draftViewMode: DraftViewMode;
}

const DEFAULT_LAYOUT_PREFS: PersistedLayoutPrefs = {
  sidebarWidth: 260,
  pdfPanelWidth: 380,
  graphInspectorWidth: 330,
  auditDrawerWidth: 320,
  editorFont: "serif",
  draftViewMode: "edit",
};

function clampWidth(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function getInitialLayoutPrefs(): PersistedLayoutPrefs {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage?.getItem?.(LAYOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedLayoutPrefs>;
        return {
          sidebarWidth: clampWidth(parsed.sidebarWidth ?? DEFAULT_LAYOUT_PREFS.sidebarWidth, 210, 360),
          pdfPanelWidth: clampWidth(parsed.pdfPanelWidth ?? DEFAULT_LAYOUT_PREFS.pdfPanelWidth, 300, 540),
          graphInspectorWidth: clampWidth(parsed.graphInspectorWidth ?? DEFAULT_LAYOUT_PREFS.graphInspectorWidth, 260, 460),
          auditDrawerWidth: clampWidth(parsed.auditDrawerWidth ?? DEFAULT_LAYOUT_PREFS.auditDrawerWidth, 260, 460),
          editorFont: parsed.editorFont === "sans" ? "sans" : "serif",
          draftViewMode:
            parsed.draftViewMode === "split" || parsed.draftViewMode === "preview"
              ? parsed.draftViewMode
              : "edit",
        };
      }
    } catch {
      // Ignore storage access or parse restrictions
    }
  }
  return { ...DEFAULT_LAYOUT_PREFS };
}

function persistLayoutPrefs(prefs: PersistedLayoutPrefs): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem?.(LAYOUT_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage access restrictions
    }
  }
}

const initialLayout = getInitialLayoutPrefs();

function getInitialLocale(): UiLocale {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === "tr" || saved === "en") return saved;
    } catch {
      // Ignore storage access restrictions
    }
  }
  return "en";
}

if (typeof document !== "undefined") {
  document.documentElement.classList.remove("dark");
  document.documentElement.dataset.theme = "warm-academic";
  document.documentElement.style.colorScheme = "light";
}

function persistLocale(locale: UiLocale): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignore storage access restrictions
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }
}

function getInitialActiveProjectId(): string | null {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage?.getItem?.(ACTIVE_PROJECT_STORAGE_KEY);
      if (saved && saved.trim()) return saved;
    } catch {
      // Ignore storage access restrictions
    }
  }
  return null;
}

function persistActiveProjectId(projectId: string | null): void {
  if (typeof window !== "undefined") {
    try {
      if (projectId) {
        window.localStorage?.setItem?.(ACTIVE_PROJECT_STORAGE_KEY, projectId);
      } else {
        window.localStorage?.removeItem?.(ACTIVE_PROJECT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access restrictions
    }
  }
}

export type WorkspaceTabId = "overview" | "autopilot" | "graph" | "matrix" | "draft" | "publishing";
export type GraphViewMode = "causal" | "neural";
export type GraphInspectorTab = "contradictions" | "gaps" | "node";

export interface GraphFilterState {
  min_paper_count: number;
  direction: RelationshipDirection | null;
  year_from: number | null;
  year_to: number | null;
  showGaps: boolean;
  onlyContradictions: boolean;
  layoutDirection: "LR" | "TB";
}

export const DEFAULT_GRAPH_FILTERS: GraphFilterState = {
  min_paper_count: 1,
  direction: null,
  year_from: null,
  year_to: null,
  showGaps: true,
  onlyContradictions: false,
  layoutDirection: "LR",
};

export const DEFAULT_MATRIX_FILTERS: ScaleMatrixFilter = {
  search: "",
  variable_id: null,
  min_alpha: null,
  max_alpha: null,
  min_sample_size: null,
  statistical_method: null,
  year_from: null,
  year_to: null,
  grounding_status: null,
  sort_by: "year",
  sort_dir: "desc",
  limit: 25,
  offset: 0,
};

export interface PdfViewerTarget {
  paperId: string;
  pageNumber: number;
  quote?: string | null;
  paperTitle?: string | null;
}

interface WorkspaceState {
  locale: UiLocale;
  activeTab: WorkspaceTabId;
  selectedPaperId: string | null;
  selectedVariableId: string | null;
  selectedScaleId: string | null;
  selectedDraftId: string | null;
  selectedEdgeKey: string | null;
  selectedGapPair: [string, string] | null;
  activeParagraphIndex: number;
  graphInspectorTab: GraphInspectorTab;
  graphFilters: GraphFilterState;
  activeJobs: Record<string, IngestionJob>;
  matrixFilters: ScaleMatrixFilter;
  pdfViewer: PdfViewerTarget | null;
  isSettingsOpen: boolean;
  isSidebarCollapsed: boolean;
  sidebarWidth: number;
  pdfPanelWidth: number;
  graphInspectorWidth: number;
  auditDrawerWidth: number;
  editorFont: EditorFont;
  draftViewMode: DraftViewMode;
  isGraphInspectorCollapsed: boolean;
  isAuditDrawerCollapsed: boolean;
  isZenMode: boolean;
  isCommandPaletteOpen: boolean;
  activeProjectId: string | null;
  screeningFilter: ScreeningStatus | "all";
  isProjectModalOpen: boolean;
  isPrismaModalOpen: boolean;
  isChatDrawerOpen: boolean;
  graphViewMode: GraphViewMode;
  isOnboardingOpen: boolean;
  isTutorialOpen: boolean;
  isShortcutsModalOpen: boolean;
  toasts: ToastItem[];

  setLocale: (locale: UiLocale) => void;
  setActiveTab: (tab: WorkspaceTabId) => void;
  setSelectedPaperId: (paperId: string | null) => void;
  setSelectedVariableId: (variableId: string | null) => void;
  setSelectedScaleId: (scaleId: string | null) => void;
  setSelectedDraftId: (draftId: string | null) => void;
  setActiveParagraphIndex: (index: number) => void;
  setSelectedEdgeKey: (edgeKey: string | null) => void;
  setSelectedGapPair: (pair: [string, string] | null) => void;
  setGraphInspectorTab: (tab: GraphInspectorTab) => void;
  setGraphFilters: (patch: Partial<GraphFilterState>) => void;
  resetGraphFilters: () => void;
  upsertJob: (job: IngestionJob) => void;
  dismissJob: (jobId: string) => void;
  setMatrixFilters: (patch: Partial<ScaleMatrixFilter>) => void;
  resetMatrixFilters: () => void;
  focusVariableInMatrix: (variableId: string | null) => void;
  focusVariableInGraph: (variableId: string | null) => void;
  focusPaperDetail: (paperId: string | null, scaleId?: string | null) => void;
  openPdfAtPage: (
    paperId: string,
    pageNumber: number,
    quote?: string | null,
    paperTitle?: string | null,
  ) => void;
  setPdfViewerPage: (pageNumber: number) => void;
  closePdfViewer: () => void;
  setSettingsOpen: (open: boolean) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setPdfPanelWidth: (width: number) => void;
  setGraphInspectorWidth: (width: number) => void;
  setAuditDrawerWidth: (width: number) => void;
  setEditorFont: (font: EditorFont) => void;
  setDraftViewMode: (mode: DraftViewMode) => void;
  setGraphInspectorCollapsed: (collapsed: boolean) => void;
  setAuditDrawerCollapsed: (collapsed: boolean) => void;
  setZenMode: (zen: boolean) => void;
  toggleZenMode: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setScreeningFilter: (status: ScreeningStatus | "all") => void;
  setProjectModalOpen: (open: boolean) => void;
  setPrismaModalOpen: (open: boolean) => void;
  setChatDrawerOpen: (open: boolean) => void;
  toggleChatDrawer: () => void;
  setGraphViewMode: (mode: GraphViewMode) => void;
  setOnboardingOpen: (open: boolean) => void;
  setTutorialOpen: (open: boolean) => void;
  setShortcutsModalOpen: (open: boolean) => void;
  pushToast: (tone: ToastItem["tone"], message: string, action?: ToastAction) => void;
  dismissToast: (id: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  locale: getInitialLocale(),
  activeTab: "matrix",
  selectedPaperId: null,
  selectedVariableId: null,
  selectedScaleId: null,
  selectedDraftId: null,
  selectedEdgeKey: null,
  selectedGapPair: null,
  activeParagraphIndex: 0,
  graphInspectorTab: "contradictions",
  graphFilters: { ...DEFAULT_GRAPH_FILTERS },
  activeJobs: {},
  matrixFilters: { ...DEFAULT_MATRIX_FILTERS },
  pdfViewer: null,
  isSettingsOpen: false,
  isSidebarCollapsed: false,
  sidebarWidth: initialLayout.sidebarWidth,
  pdfPanelWidth: initialLayout.pdfPanelWidth,
  graphInspectorWidth: initialLayout.graphInspectorWidth,
  auditDrawerWidth: initialLayout.auditDrawerWidth,
  editorFont: initialLayout.editorFont,
  draftViewMode: initialLayout.draftViewMode,
  isGraphInspectorCollapsed: false,
  isAuditDrawerCollapsed: false,
  isZenMode: false,
  isCommandPaletteOpen: false,
  activeProjectId: getInitialActiveProjectId(),
  screeningFilter: "all",
  isProjectModalOpen: false,
  isPrismaModalOpen: false,
  isChatDrawerOpen: false,
  graphViewMode: "causal",
  isOnboardingOpen: false,
  isTutorialOpen: false,
  isShortcutsModalOpen: false,
  toasts: [],

  setLocale: (locale) => {
    persistLocale(locale);
    set({ locale });
  },
  setActiveTab: (activeTab) => set({ activeTab }),
  setSelectedPaperId: (selectedPaperId) => set({ selectedPaperId }),
  setSelectedVariableId: (selectedVariableId) => set({ selectedVariableId }),
  setSelectedScaleId: (selectedScaleId) => set({ selectedScaleId }),
  setSelectedDraftId: (selectedDraftId) => set({ selectedDraftId, activeParagraphIndex: 0 }),
  setActiveParagraphIndex: (activeParagraphIndex) => set({ activeParagraphIndex }),
  setSelectedEdgeKey: (selectedEdgeKey) => set({ selectedEdgeKey }),
  setSelectedGapPair: (selectedGapPair) => set({ selectedGapPair }),
  setGraphInspectorTab: (graphInspectorTab) => set({ graphInspectorTab }),

  setGraphFilters: (patch) =>
    set((state) => ({
      graphFilters: { ...state.graphFilters, ...patch },
    })),

  resetGraphFilters: () =>
    set({
      graphFilters: { ...DEFAULT_GRAPH_FILTERS },
      selectedEdgeKey: null,
      selectedGapPair: null,
    }),

  upsertJob: (job) =>
    set((state) => ({
      activeJobs: { ...state.activeJobs, [job.id]: job },
    })),

  dismissJob: (jobId) =>
    set((state) => {
      const next = { ...state.activeJobs };
      delete next[jobId];
      return { activeJobs: next };
    }),

  setMatrixFilters: (patch) =>
    set((state) => {
      const resetOffset = patch.offset === undefined ? 0 : patch.offset;
      return {
        matrixFilters: {
          ...state.matrixFilters,
          ...patch,
          offset: resetOffset,
        },
      };
    }),

  resetMatrixFilters: () =>
    set({
      matrixFilters: { ...DEFAULT_MATRIX_FILTERS },
      selectedVariableId: null,
    }),

  focusVariableInMatrix: (variableId) =>
    set((state) => ({
      selectedVariableId: variableId,
      activeTab: "matrix",
      matrixFilters: {
        ...state.matrixFilters,
        variable_id: variableId,
        offset: 0,
      },
    })),

  focusVariableInGraph: (variableId) =>
    set({
      selectedVariableId: variableId,
      activeTab: "graph",
      graphInspectorTab: "node",
    }),

  focusPaperDetail: (paperId, scaleId = null) =>
    set((state) => ({
      selectedPaperId: paperId,
      selectedScaleId: scaleId,
      isChatDrawerOpen: paperId !== null ? false : state.isChatDrawerOpen,
    })),

  openPdfAtPage: (paperId, pageNumber, quote = null, paperTitle = null) =>
    set((state) => ({
      isSidebarCollapsed:
        typeof window !== "undefined" && window.innerWidth < 1440
          ? true
          : state.isSidebarCollapsed,
      pdfViewer: {
        paperId,
        pageNumber: Math.max(1, Math.floor(pageNumber || 1)),
        quote: quote ?? null,
        paperTitle: paperTitle ?? null,
      },
    })),

  setPdfViewerPage: (pageNumber) =>
    set((state) => {
      if (!state.pdfViewer) return state;
      return {
        pdfViewer: {
          ...state.pdfViewer,
          pageNumber: Math.max(1, Math.floor(pageNumber || 1)),
        },
      };
    }),

  closePdfViewer: () => set({ pdfViewer: null }),

  setSettingsOpen: (isSettingsOpen) => set({ isSettingsOpen }),
  setSidebarCollapsed: (isSidebarCollapsed) => set({ isSidebarCollapsed }),
  setSidebarWidth: (width) =>
    set((state) => {
      const next = clampWidth(width, 210, 360);
      persistLayoutPrefs({
        sidebarWidth: next,
        pdfPanelWidth: state.pdfPanelWidth,
        graphInspectorWidth: state.graphInspectorWidth,
        auditDrawerWidth: state.auditDrawerWidth,
        editorFont: state.editorFont,
        draftViewMode: state.draftViewMode,
      });
      return { sidebarWidth: next };
    }),
  setPdfPanelWidth: (width) =>
    set((state) => {
      const next = clampWidth(width, 300, 540);
      persistLayoutPrefs({
        sidebarWidth: state.sidebarWidth,
        pdfPanelWidth: next,
        graphInspectorWidth: state.graphInspectorWidth,
        auditDrawerWidth: state.auditDrawerWidth,
        editorFont: state.editorFont,
        draftViewMode: state.draftViewMode,
      });
      return { pdfPanelWidth: next };
    }),
  setGraphInspectorWidth: (width) =>
    set((state) => {
      const next = clampWidth(width, 260, 460);
      persistLayoutPrefs({
        sidebarWidth: state.sidebarWidth,
        pdfPanelWidth: state.pdfPanelWidth,
        graphInspectorWidth: next,
        auditDrawerWidth: state.auditDrawerWidth,
        editorFont: state.editorFont,
        draftViewMode: state.draftViewMode,
      });
      return { graphInspectorWidth: next };
    }),
  setAuditDrawerWidth: (width) =>
    set((state) => {
      const next = clampWidth(width, 260, 460);
      persistLayoutPrefs({
        sidebarWidth: state.sidebarWidth,
        pdfPanelWidth: state.pdfPanelWidth,
        graphInspectorWidth: state.graphInspectorWidth,
        auditDrawerWidth: next,
        editorFont: state.editorFont,
        draftViewMode: state.draftViewMode,
      });
      return { auditDrawerWidth: next };
    }),
  setEditorFont: (editorFont) =>
    set((state) => {
      persistLayoutPrefs({
        sidebarWidth: state.sidebarWidth,
        pdfPanelWidth: state.pdfPanelWidth,
        graphInspectorWidth: state.graphInspectorWidth,
        auditDrawerWidth: state.auditDrawerWidth,
        editorFont,
        draftViewMode: state.draftViewMode,
      });
      return { editorFont };
    }),
  setDraftViewMode: (draftViewMode) =>
    set((state) => {
      persistLayoutPrefs({
        sidebarWidth: state.sidebarWidth,
        pdfPanelWidth: state.pdfPanelWidth,
        graphInspectorWidth: state.graphInspectorWidth,
        auditDrawerWidth: state.auditDrawerWidth,
        editorFont: state.editorFont,
        draftViewMode,
      });
      return { draftViewMode };
    }),
  setGraphInspectorCollapsed: (isGraphInspectorCollapsed) => set({ isGraphInspectorCollapsed }),
  setAuditDrawerCollapsed: (isAuditDrawerCollapsed) => set({ isAuditDrawerCollapsed }),
  setZenMode: (isZenMode) => set({ isZenMode }),
  toggleZenMode: () => set((state) => ({ isZenMode: !state.isZenMode })),
  setCommandPaletteOpen: (isCommandPaletteOpen) => set({ isCommandPaletteOpen }),
  setActiveProjectId: (activeProjectId) => {
    persistActiveProjectId(activeProjectId);
    set({ activeProjectId, screeningFilter: "all" });
  },
  setScreeningFilter: (screeningFilter) => set({ screeningFilter }),
  setProjectModalOpen: (isProjectModalOpen) => set({ isProjectModalOpen }),
  setPrismaModalOpen: (isPrismaModalOpen) => set({ isPrismaModalOpen }),
  setChatDrawerOpen: (isChatDrawerOpen) =>
    set((state) => ({
      isChatDrawerOpen,
      selectedPaperId: isChatDrawerOpen ? null : state.selectedPaperId,
    })),
  toggleChatDrawer: () =>
    set((state) => ({
      isChatDrawerOpen: !state.isChatDrawerOpen,
      selectedPaperId: !state.isChatDrawerOpen ? null : state.selectedPaperId,
    })),
  setGraphViewMode: (graphViewMode) => set({ graphViewMode }),
  setOnboardingOpen: (isOnboardingOpen) => set({ isOnboardingOpen }),
  setTutorialOpen: (isTutorialOpen) => set({ isTutorialOpen }),
  setShortcutsModalOpen: (isShortcutsModalOpen) => set({ isShortcutsModalOpen }),
  pushToast: (tone, message, action) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { id, tone, message, action }],
    }));
    setTimeout(() => {
      set((state) => ({
        toasts: state.toasts.filter((item) => item.id !== id),
      }));
    }, action ? 5500 : 4500);
  },
  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((item) => item.id !== id),
    })),
}));
