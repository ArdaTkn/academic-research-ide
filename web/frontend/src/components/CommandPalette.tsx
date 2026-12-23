import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  FileText,
  FolderKanban,
  GitFork,
  GitMerge,
  Languages,
  LayoutDashboard,
  Maximize2,
  MessageSquareText,
  Network,
  PanelLeft,
  Search,
  Settings,
  Table2,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

interface PaletteItem {
  id: string;
  group: "actions" | "papers" | "variables" | "drafts";
  label: string;
  sublabel?: string;
  badge?: string;
  icon: typeof Search;
  onSelect: () => void;
}

export function CommandPalette() {
  const { t, locale, setLocale } = useI18n();
  const queryClient = useQueryClient();
  const isOpen = useWorkspaceStore((s) => s.isCommandPaletteOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const toggleZenMode = useWorkspaceStore((s) => s.toggleZenMode);
  const isSidebarCollapsed = useWorkspaceStore((s) => s.isSidebarCollapsed);
  const setSidebarCollapsed = useWorkspaceStore((s) => s.setSidebarCollapsed);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const focusVariableInGraph = useWorkspaceStore((s) => s.focusVariableInGraph);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setProjectModalOpen = useWorkspaceStore((s) => s.setProjectModalOpen);
  const setPrismaModalOpen = useWorkspaceStore((s) => s.setPrismaModalOpen);
  const setChatDrawerOpen = useWorkspaceStore((s) => s.setChatDrawerOpen);
  const setGraphViewMode = useWorkspaceStore((s) => s.setGraphViewMode);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => apiClient.getProjects(),
    enabled: isOpen,
  });

  const papersQuery = useQuery({
    queryKey: ["papers", "", activeProjectId, "all"],
    queryFn: () => apiClient.getPapers({ project_id: activeProjectId ?? undefined, limit: 100 }),
    enabled: isOpen,
  });

  const graphQuery = useQuery({
    queryKey: ["graph", locale, activeProjectId],
    queryFn: () => apiClient.getGraph({ project_id: activeProjectId }),
    enabled: isOpen,
  });

  const draftsQuery = useQuery({
    queryKey: ["drafts", activeProjectId],
    queryFn: () => apiClient.getDrafts(activeProjectId),
    enabled: isOpen,
  });

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const nextLocale = locale === "en" ? "tr" : "en";
    const actions: PaletteItem[] = [
      {
        id: "act-overview",
        group: "actions",
        label: t("cmd.action.openOverview"),
        badge: "⌘4",
        icon: LayoutDashboard,
        onSelect: () => setActiveTab("overview"),
      },
      {
        id: "act-neural",
        group: "actions",
        label: t("cmd.action.openNeuralMap"),
        icon: Network,
        onSelect: () => {
          setGraphViewMode("neural");
          setActiveTab("graph");
        },
      },
      {
        id: "act-graph",
        group: "actions",
        label: t("cmd.action.openGraph"),
        badge: "⌘1",
        icon: GitFork,
        onSelect: () => setActiveTab("graph"),
      },
      {
        id: "act-matrix",
        group: "actions",
        label: t("cmd.action.openMatrix"),
        badge: "⌘2",
        icon: Table2,
        onSelect: () => setActiveTab("matrix"),
      },
      {
        id: "act-draft",
        group: "actions",
        label: t("cmd.action.openDraft"),
        badge: "⌘3",
        icon: FileText,
        onSelect: () => setActiveTab("draft"),
      },
      {
        id: "act-zen",
        group: "actions",
        label: t("cmd.action.toggleZen"),
        badge: "⌘⇧Z",
        icon: Maximize2,
        onSelect: () => toggleZenMode(),
      },
      {
        id: "act-sidebar",
        group: "actions",
        label: t("cmd.action.toggleSidebar"),
        icon: PanelLeft,
        onSelect: () => setSidebarCollapsed(!isSidebarCollapsed),
      },
      {
        id: "act-lang",
        group: "actions",
        label: t("cmd.action.toggleLanguage"),
        badge: nextLocale.toUpperCase(),
        icon: Languages,
        onSelect: () => {
          setLocale(nextLocale);
          void apiClient
            .patchConfig({ ui_locale: nextLocale })
            .then((updated) => queryClient.setQueryData(["config"], updated))
            .catch(() => {});
        },
      },
      {
        id: "act-qa",
        group: "actions",
        label: t("cmd.action.openQa"),
        icon: MessageSquareText,
        onSelect: () => setChatDrawerOpen(true),
      },
      {
        id: "act-projects",
        group: "actions",
        label: t("cmd.action.openProjects"),
        icon: FolderKanban,
        onSelect: () => setProjectModalOpen(true),
      },
      ...(activeProjectId
        ? [
            {
              id: "act-prisma",
              group: "actions" as const,
              label: t("cmd.action.openPrisma"),
              icon: GitMerge,
              onSelect: () => setPrismaModalOpen(true),
            },
            {
              id: "act-all-papers",
              group: "actions" as const,
              label: t("cmd.action.allPapers"),
              icon: BookOpen,
              onSelect: () => setActiveProjectId(null),
            },
          ]
        : []),
      ...(Array.isArray(projectsQuery.data)
        ? projectsQuery.data
            .filter((proj) => proj.id !== activeProjectId)
            .map((proj) => ({
              id: `act-proj-${proj.id}`,
              group: "actions" as const,
              label: t("cmd.action.switchProject", { name: proj.name }),
              icon: FolderKanban,
              onSelect: () => setActiveProjectId(proj.id),
            }))
        : []),
      {
        id: "act-settings",
        group: "actions",
        label: t("cmd.action.openSettings"),
        icon: Settings,
        onSelect: () => setSettingsOpen(true),
      },
    ];

    const papers: PaletteItem[] = (papersQuery.data?.items ?? []).map((p) => ({
      id: `paper-${p.id}`,
      group: "papers",
      label: p.title,
      sublabel: [p.authors[0], p.year, p.citation_key ? `@${p.citation_key}` : null]
        .filter(Boolean)
        .join(" · "),
      icon: BookOpen,
      onSelect: () => focusPaperDetail(p.id),
    }));

    const variables: PaletteItem[] = (graphQuery.data?.nodes ?? []).map((n) => ({
      id: `var-${n.variable_id}`,
      group: "variables",
      label: n.display_label,
      sublabel: `${n.canonical_name} · ${t("graph.node.papers", { count: n.paper_count })}`,
      icon: Zap,
      onSelect: () => focusVariableInGraph(n.variable_id),
    }));

    const drafts: PaletteItem[] = (draftsQuery.data ?? []).map((d) => ({
      id: `draft-${d.id}`,
      group: "drafts",
      label: d.title,
      icon: FileText,
      onSelect: () => {
        setActiveTab("draft");
        setSelectedDraftId(d.id);
      },
    }));

    const all = [...actions, ...papers, ...variables, ...drafts];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 20);
    return all
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          (item.sublabel && item.sublabel.toLowerCase().includes(q)),
      )
      .slice(0, 24);
  }, [
    activeProjectId,
    draftsQuery.data,
    focusPaperDetail,
    focusVariableInGraph,
    graphQuery.data?.nodes,
    isSidebarCollapsed,
    locale,
    papersQuery.data?.items,
    projectsQuery.data,
    query,
    queryClient,
    setActiveProjectId,
    setActiveTab,
    setChatDrawerOpen,
    setLocale,
    setPrismaModalOpen,
    setProjectModalOpen,
    setSelectedDraftId,
    setSettingsOpen,
    setSidebarCollapsed,
    t,
    toggleZenMode,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const executeItem = (item: PaletteItem) => {
    setOpen(false);
    item.onSelect();
  };

  const groupLabels: Record<PaletteItem["group"], string> = {
    actions: t("cmd.group.actions"),
    papers: t("cmd.group.papers"),
    variables: t("cmd.group.variables"),
    drafts: t("cmd.group.drafts"),
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 px-4 pt-20 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("cmd.trigger")}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, Math.max(0, items.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && items.length > 0) {
                e.preventDefault();
                executeItem(items[Math.min(activeIndex, items.length - 1)]);
              }
            }}
            placeholder={t("cmd.placeholder")}
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            Esc
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2" role="listbox" aria-label={t("cmd.trigger")}>
          {items.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-slate-500">{t("cmd.empty")}</div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const showGroup = idx === 0 || items[idx - 1].group !== item.group;
              const active = idx === activeIndex;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {groupLabels[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition ${
                      active ? "bg-indigo-50 text-indigo-900" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? "text-indigo-600" : "text-slate-400"}`} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{item.label}</div>
                        {item.sublabel && (
                          <div className="truncate text-[11px] text-slate-500">{item.sublabel}</div>
                        )}
                      </div>
                    </div>
                    {item.badge && (
                      <kbd className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                        {item.badge}
                      </kbd>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
