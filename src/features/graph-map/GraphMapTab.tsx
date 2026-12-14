import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type EdgeMouseHandler,
  type NodeMouseHandler,
} from "@xyflow/react";
import {
  AlertTriangle,
  ChevronDown,
  Compass,
  Download,
  FilePlus2,
  FileText,
  FilterX,
  GitCompareArrows,
  GitFork,
  Lightbulb,
  Loader2,
  Merge,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { ResizeHandle } from "@/components/ResizeHandle";
import { ConceptNode, type ConceptFlowNode } from "@/features/graph-map/ConceptNode";
import { ContradictionComparisonPanel } from "@/features/graph-map/ContradictionComparisonPanel";
import { buildGraphSvg, buildMermaidDiagram, triggerTextDownload } from "@/features/graph-map/exportGraph";
import { ForestPlotCard } from "@/features/graph-map/ForestPlotCard";
import { computeDagreLayout } from "@/features/graph-map/layout";
import { NeuralMapCanvas } from "@/features/graph-map/NeuralMapCanvas";
import { VariableMergeModal } from "@/features/graph-map/VariableMergeModal";
import { useI18n } from "@/i18n";
import { DEFAULT_GRAPH_FILTERS, useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { GapProposalResponse, RelationshipDirection } from "@/types/contracts";

const NODE_TYPES = { concept: ConceptNode };

const EDGE_COLOR: Record<RelationshipDirection, string> = {
  positive: "#2f6842",
  negative: "#a13428",
  insignificant: "#746653",
  mixed: "#b07817",
  curvilinear: "#6d4c7d",
};

const EDGE_SIGN: Record<RelationshipDirection, string> = {
  positive: "+",
  negative: "−",
  insignificant: "n.s.",
  mixed: "±",
  curvilinear: "∩",
};

export function GraphMapTab() {
  const { t, locale, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const graphFilters = useWorkspaceStore((s) => s.graphFilters);
  const setGraphFilters = useWorkspaceStore((s) => s.setGraphFilters);
  const resetGraphFilters = useWorkspaceStore((s) => s.resetGraphFilters);
  const selectedVariableId = useWorkspaceStore((s) => s.selectedVariableId);
  const setSelectedVariableId = useWorkspaceStore((s) => s.setSelectedVariableId);
  const selectedEdgeKey = useWorkspaceStore((s) => s.selectedEdgeKey);
  const setSelectedEdgeKey = useWorkspaceStore((s) => s.setSelectedEdgeKey);
  const selectedGapPair = useWorkspaceStore((s) => s.selectedGapPair);
  const setSelectedGapPair = useWorkspaceStore((s) => s.setSelectedGapPair);
  const graphInspectorTab = useWorkspaceStore((s) => s.graphInspectorTab);
  const setGraphInspectorTab = useWorkspaceStore((s) => s.setGraphInspectorTab);
  const focusVariableInMatrix = useWorkspaceStore((s) => s.focusVariableInMatrix);
  const graphInspectorWidth = useWorkspaceStore((s) => s.graphInspectorWidth);
  const setGraphInspectorWidth = useWorkspaceStore((s) => s.setGraphInspectorWidth);
  const isGraphInspectorCollapsed = useWorkspaceStore((s) => s.isGraphInspectorCollapsed);
  const setGraphInspectorCollapsed = useWorkspaceStore((s) => s.setGraphInspectorCollapsed);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const graphViewMode = useWorkspaceStore((s) => s.graphViewMode);
  const setGraphViewMode = useWorkspaceStore((s) => s.setGraphViewMode);

  const [isMergeOpen, setMergeOpen] = useState(false);
  const [gapProposal, setGapProposal] = useState<GapProposalResponse | null>(null);
  const [nodeSearch, setNodeSearch] = useState("");
  const [egoDepth, setEgoDepth] = useState<0 | 1 | 2>(0);
  const [mermaidCopiedNotice, setMermaidCopiedNotice] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [isExportOpen, setExportOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isExportOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [isExportOpen]);

  const proposalMutation = useMutation({
    mutationFn: (pair: [string, string]) =>
      apiClient.proposeGapHypotheses({
        source_variable_id: pair[0],
        target_variable_id: pair[1],
        project_id: activeProjectId,
        locale,
      }),
    onSuccess: (res) => {
      setGapProposal(res);
    },
  });

  const createDraftFromProposalMutation = useMutation({
    mutationFn: (proposal: GapProposalResponse) => {
      const rqBlock = proposal.research_questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
      const hypBlock = proposal.hypotheses
        .map((h) => `- **${h.code}:** ${h.statement}\n  - *${h.rationale}*`)
        .join("\n");
      const scaleBlock =
        proposal.recommended_scales.length > 0
          ? proposal.recommended_scales
              .map(
                (s) =>
                  `- **${s.scale_name}** (${s.variable_label}, ${s.paper_title}, α=${s.cronbach_alpha?.toFixed(2) ?? "—"})`,
              )
              .join("\n")
          : `- ${t("gapProposal.noScales")}`;
      const md = [
        `# ${t("gapProposal.draftTitle", { src: proposal.source_label, tgt: proposal.target_label })}`,
        "",
        `## ${t("gapProposal.rqs")}`,
        rqBlock,
        "",
        `## ${t("gapProposal.hypotheses")}`,
        hypBlock,
        "",
        `## ${t("gapProposal.method")}`,
        proposal.suggested_methodology,
        "",
        `## ${t("gapProposal.scales", { count: proposal.recommended_scales.length })}`,
        scaleBlock,
      ].join("\n");
      return apiClient.createDraft({
        title: t("gapProposal.draftTitle", { src: proposal.source_label, tgt: proposal.target_label }),
        content_markdown: md,
        project_id: activeProjectId,
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
      setSelectedDraftId(created.id);
      setActiveTab("draft");
    },
  });

  const graphQuery = useQuery({
    queryKey: [
      "graph",
      locale,
      activeProjectId,
      graphFilters.min_paper_count,
      graphFilters.direction,
      graphFilters.year_from,
      graphFilters.year_to,
    ],
    queryFn: () =>
      apiClient.getGraph({
        min_paper_count: graphFilters.min_paper_count,
        direction: graphFilters.direction,
        year_from: graphFilters.year_from,
        year_to: graphFilters.year_to,
        project_id: activeProjectId,
      }),
  });

  const data = graphQuery.data;

  // Ego-Network (1-hop / 2-hop) ve görünür kenar/düğüm alt kümesi
  const egoNodeSet = useMemo(() => {
    if (!data || egoDepth === 0 || !selectedVariableId) return null;
    const visited = new Set<string>([selectedVariableId]);
    let frontier = new Set<string>([selectedVariableId]);
    for (let hop = 0; hop < egoDepth; hop += 1) {
      const next = new Set<string>();
      for (const edge of data.edges) {
        if (frontier.has(edge.source_variable_id) && !visited.has(edge.target_variable_id)) {
          visited.add(edge.target_variable_id);
          next.add(edge.target_variable_id);
        }
        if (frontier.has(edge.target_variable_id) && !visited.has(edge.source_variable_id)) {
          visited.add(edge.source_variable_id);
          next.add(edge.source_variable_id);
        }
      }
      frontier = next;
    }
    return visited;
  }, [data, egoDepth, selectedVariableId]);

  const visibleNodes = useMemo(() => {
    if (!data) return [];
    if (!egoNodeSet) return data.nodes;
    return data.nodes.filter((n) => egoNodeSet.has(n.variable_id));
  }, [data, egoNodeSet]);

  const matchingSearchNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!data || !q) return [];
    return data.nodes
      .filter(
        (n) =>
          n.display_label.toLowerCase().includes(q) || n.canonical_name.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [data, nodeSearch]);

  const visibleGraphEdges = useMemo(() => {
    if (!data) return [];
    let edges = graphFilters.onlyContradictions
      ? data.edges.filter((e) => e.has_contradiction)
      : data.edges;
    if (egoNodeSet) {
      edges = edges.filter(
        (e) => egoNodeSet.has(e.source_variable_id) && egoNodeSet.has(e.target_variable_id),
      );
    }
    return edges;
  }, [data, graphFilters.onlyContradictions, egoNodeSet]);

  // Odaklanılan düğümün 1-adım komşuluk kümesi (seçimde alakasızları hafifçe soluklaştırmak için)
  const focusedNeighborhood = useMemo(() => {
    if (!selectedVariableId) return null;
    const neighbors = new Set<string>([selectedVariableId]);
    for (const edge of visibleGraphEdges) {
      if (edge.source_variable_id === selectedVariableId) neighbors.add(edge.target_variable_id);
      if (edge.target_variable_id === selectedVariableId) neighbors.add(edge.source_variable_id);
    }
    return neighbors;
  }, [selectedVariableId, visibleGraphEdges]);

  const layoutPositions = useMemo(() => {
    if (!data) return {};
    return computeDagreLayout(visibleNodes, visibleGraphEdges, graphFilters.layoutDirection);
  }, [data, visibleNodes, visibleGraphEdges, graphFilters.layoutDirection]);

  const gapEndpointSet = useMemo(() => {
    const set = new Set<string>();
    if (selectedGapPair) {
      set.add(selectedGapPair[0]);
      set.add(selectedGapPair[1]);
    }
    return set;
  }, [selectedGapPair]);

  const flowNodes: ConceptFlowNode[] = useMemo(() => {
    if (!data) return [];
    return visibleNodes.map((n) => ({
      id: n.variable_id,
      type: "concept",
      position: layoutPositions[n.variable_id] ?? { x: 0, y: 0 },
      selected: selectedVariableId === n.variable_id,
      data: {
        variable_id: n.variable_id,
        label: n.display_label,
        paper_count: n.paper_count,
        roles_seen: n.roles_seen,
        degree_centrality: n.degree_centrality,
        is_gap_endpoint: gapEndpointSet.has(n.variable_id),
        dimmed: Boolean(focusedNeighborhood && !focusedNeighborhood.has(n.variable_id)),
      },
    }));
  }, [data, visibleNodes, layoutPositions, selectedVariableId, gapEndpointSet, focusedNeighborhood]);

  const flowEdges: Edge[] = useMemo(() => {
    if (!data) return [];
    const empirical: Edge[] = visibleGraphEdges.map((edge) => {
      const isSelected = selectedEdgeKey === edge.edge_key;
      const isIncidentToSelectedNode =
        selectedVariableId &&
        (edge.source_variable_id === selectedVariableId || edge.target_variable_id === selectedVariableId);
      const dimmed = Boolean(selectedVariableId && !isIncidentToSelectedNode && !isSelected);
      const stroke = edge.has_contradiction ? "#b07817" : EDGE_COLOR[edge.dominant_direction];
      const label = edge.has_contradiction
        ? t("graph.edgeContradiction", { count: edge.total_studies })
        : `${EDGE_SIGN[edge.dominant_direction]} (${edge.total_studies})`;

      return {
        id: edge.edge_key,
        type: "default",
        source: edge.source_variable_id,
        target: edge.target_variable_id,
        label,
        animated: edge.has_contradiction,
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
        style: {
          stroke,
          strokeWidth: isSelected ? 3.5 : isIncidentToSelectedNode ? 2.6 : Math.min(3.2, 1.6 + edge.total_studies * 0.35),
          strokeDasharray: edge.dominant_direction === "insignificant" && !edge.has_contradiction ? "5 4" : undefined,
          opacity: dimmed ? 0.25 : 0.92,
        },
        labelStyle: {
          fontSize: 11,
          fontWeight: edge.has_contradiction || isSelected ? 700 : 600,
          fill: edge.has_contradiction ? "#54340a" : "#382f25",
          opacity: dimmed ? 0.45 : 1,
        },
        labelBgPadding: [8, 4],
        labelBgBorderRadius: 999,
        labelBgStyle: {
          fill: edge.has_contradiction ? "#faf0d7" : "#faf6ee",
          fillOpacity: dimmed ? 0.65 : 0.96,
          stroke: edge.has_contradiction ? "#e7c87e" : "#dfd5c3",
          strokeWidth: 1,
        },
      };
    });

    if (!graphFilters.showGaps || graphFilters.onlyContradictions) {
      return empirical;
    }

    const gapEdges: Edge[] = data.gaps.slice(0, 12).map((gap) => {
      const isPairSelected =
        selectedGapPair &&
        ((selectedGapPair[0] === gap.source_variable_id && selectedGapPair[1] === gap.target_variable_id) ||
          (selectedGapPair[1] === gap.source_variable_id && selectedGapPair[0] === gap.target_variable_id));
      return {
        id: `gap::${gap.source_variable_id}::${gap.target_variable_id}`,
        type: "default",
        source: gap.source_variable_id,
        target: gap.target_variable_id,
        label: t("graph.edgeGap", {
          score: formatNumber(gap.gap_score, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        }),
        style: {
          stroke: "#2f6773",
          strokeWidth: isPairSelected ? 2.8 : 1.5,
          strokeDasharray: "6 5",
          opacity: isPairSelected ? 1 : selectedVariableId ? 0.35 : 0.78,
        },
        labelStyle: { fontSize: 10, fontWeight: 600, fill: "#20454e" },
        labelBgPadding: [8, 3],
        labelBgBorderRadius: 999,
        labelBgStyle: {
          fill: "#e6eff0",
          fillOpacity: 0.96,
          stroke: "#b1cdd1",
          strokeWidth: 1,
        },
      };
    });

    return [...empirical, ...gapEdges];
  }, [
    data,
    visibleGraphEdges,
    selectedEdgeKey,
    selectedVariableId,
    graphFilters.showGaps,
    graphFilters.onlyContradictions,
    selectedGapPair,
    t,
    formatNumber,
  ]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (graphFilters.min_paper_count > DEFAULT_GRAPH_FILTERS.min_paper_count) count += 1;
    if (graphFilters.direction !== null) count += 1;
    if (graphFilters.year_from !== null) count += 1;
    if (graphFilters.year_to !== null) count += 1;
    if (!graphFilters.showGaps) count += 1;
    if (graphFilters.onlyContradictions) count += 1;
    if (egoDepth > 0) count += 1;
    return count;
  }, [graphFilters, egoDepth]);

  const selectedNode = useMemo(
    () => data?.nodes.find((n) => n.variable_id === selectedVariableId) ?? null,
    [data, selectedVariableId],
  );

  const selectedContradiction = useMemo(() => {
    if (!data || data.contradictions.length === 0) return null;
    if (selectedEdgeKey) {
      const matched = data.contradictions.find((c) => c.edge_key === selectedEdgeKey);
      if (matched) return matched;
    }
    return data.contradictions[0];
  }, [data, selectedEdgeKey]);

  const clearSelection = () => {
    setSelectedVariableId(null);
    setSelectedEdgeKey(null);
    setSelectedGapPair(null);
    setEgoDepth(0);
  };

  const handleNodeClick: NodeMouseHandler<ConceptFlowNode> = (_event, node) => {
    setSelectedVariableId(node.id);
    setSelectedGapPair(null);
    setGraphInspectorTab("node");
  };

  const handleEdgeClick: EdgeMouseHandler = (_event, edge) => {
    if (edge.id.startsWith("gap::")) {
      const [, src, tgt] = edge.id.split("::");
      setSelectedGapPair([src, tgt]);
      setGraphInspectorTab("gaps");
      return;
    }
    setSelectedEdgeKey(edge.id);
    setSelectedGapPair(null);
    if (data?.contradictions.some((c) => c.edge_key === edge.id)) {
      setGraphInspectorTab("contradictions");
    } else {
      setGraphInspectorTab("node");
    }
  };

  const handleExportSvg = () => {
    if (!data) return;
    const svg = buildGraphSvg(visibleNodes, visibleGraphEdges, layoutPositions);
    triggerTextDownload("causal-literature-map.svg", svg, "image/svg+xml;charset=utf-8");
    setExportOpen(false);
  };

  const handleExportMermaid = () => {
    if (!data) return;
    const mmd = buildMermaidDiagram(
      visibleNodes,
      visibleGraphEdges,
      graphFilters.showGaps && !graphFilters.onlyContradictions ? data.gaps : [],
    );
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(mmd).catch(() => {});
    }
    triggerTextDownload("causal-literature-map.mmd", mmd, "text/plain;charset=utf-8");
    setExportOpen(false);
    setMermaidCopiedNotice(true);
    setTimeout(() => setMermaidCopiedNotice(false), 2500);
  };

  const errorMessage =
    graphQuery.error instanceof ApiClientError
      ? `${graphQuery.error.error_code}: ${graphQuery.error.message}`
      : graphQuery.isError
        ? t("graph.loadFailed")
        : null;

  const hasSelection = Boolean(selectedVariableId || selectedEdgeKey || selectedGapPair);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#f3ece0]">
      {/* Üst araç çubuğu */}
      <div className="border-b border-[#dfd5c3] bg-[#faf6ee]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <div className="inline-flex shrink-0 items-center rounded-xl border border-[#dfd5c3] bg-[#efe7d8] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setGraphViewMode("causal")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                  graphViewMode === "causal"
                    ? "bg-[#faf6ee] text-[#7b460c] shadow-xs"
                    : "text-[#5f5242] hover:text-[#2b241b]"
                }`}
              >
                <GitFork className="h-3.5 w-3.5" />
                <span>{t("graph.mode.causal")}</span>
              </button>
              <button
                type="button"
                onClick={() => setGraphViewMode("neural")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                  graphViewMode === "neural"
                    ? "bg-[#faf6ee] text-[#7b460c] shadow-xs"
                    : "text-[#5f5242] hover:text-[#2b241b]"
                }`}
              >
                <Network className="h-3.5 w-3.5" />
                <span>{t("graph.mode.neural")}</span>
              </button>
            </div>

            <div className="hidden items-center gap-2 sm:flex">
              <h1 className="truncate font-academic text-sm font-semibold tracking-tight text-[#2b241b]">
                {t("graph.title")}
              </h1>
              {graphViewMode === "causal" && data && data.nodes.length > 0 && (
                <span className="shrink-0 rounded-full border border-[#dfd5c3] bg-[#f3ece0] px-2.5 py-0.5 text-[11px] font-medium text-[#5f5242] tabular-nums">
                  {t("graph.statsBadge", {
                    nodes: visibleNodes.length,
                    edges: visibleGraphEdges.length,
                  })}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {graphViewMode === "causal" && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#968772]" />
                  <input
                    type="text"
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && matchingSearchNodes.length > 0) {
                        setSelectedVariableId(matchingSearchNodes[0].variable_id);
                        setGraphInspectorTab("node");
                        setNodeSearch("");
                      } else if (e.key === "Escape") {
                        setNodeSearch("");
                      }
                    }}
                    placeholder={t("graph.searchNodePlaceholder")}
                    className="h-8 w-40 rounded-lg border border-[#dfd5c3] bg-[#f3ece0]/75 pl-8 pr-7 text-xs text-[#2b241b] placeholder:text-[#968772] focus:border-[#935711] focus:bg-[#faf6ee] focus:outline-none lg:w-48"
                  />
                  {nodeSearch && (
                    <button
                      type="button"
                      onClick={() => setNodeSearch("")}
                      aria-label={t("common.close")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#968772] hover:text-[#2b241b]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {matchingSearchNodes.length > 0 && (
                    <div className="absolute left-0 top-full z-40 mt-1.5 w-60 rounded-xl border border-[#cfc2ac] bg-[#faf6ee] p-1 shadow-lg">
                      {matchingSearchNodes.map((match) => (
                        <button
                          key={match.variable_id}
                          type="button"
                          onClick={() => {
                            setSelectedVariableId(match.variable_id);
                            setGraphInspectorTab("node");
                            setNodeSearch("");
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#2b241b] hover:bg-[#f7ebd4]"
                        >
                          <span className="truncate font-medium">{match.display_label}</span>
                          <span className="shrink-0 text-[10px] text-[#746653] tabular-nums">
                            {t("graph.node.papers", { count: match.paper_count })}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowFilters((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition ${
                    showFilters || activeFilterCount > 0
                      ? "border-[#cca059] bg-[#f7ebd4] text-[#7b460c]"
                      : "border-[#dfd5c3] bg-[#faf6ee] text-[#4c4134] hover:bg-[#f3ece0]"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{t("graph.filtersToggle")}</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#935711] px-1 text-[10px] font-bold text-[#fffdf8] tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setGraphFilters({ layoutDirection: graphFilters.layoutDirection === "LR" ? "TB" : "LR" })
                  }
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 text-xs font-medium text-[#4c4134] transition hover:bg-[#f3ece0]"
                  title={t("graph.layoutLabel")}
                >
                  <Compass className="h-3.5 w-3.5 text-[#746653]" />
                  <span>
                    {graphFilters.layoutDirection === "LR"
                      ? t("graph.layoutHorizontal")
                      : t("graph.layoutVertical")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setMergeOpen(true)}
                  disabled={!data || data.nodes.length < 2}
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 text-xs font-medium text-[#4c4134] transition hover:bg-[#f3ece0] disabled:opacity-40"
                >
                  <Merge className="h-3.5 w-3.5 text-[#935711]" />
                  <span>{t("graph.mergeVariables")}</span>
                </button>

                <div className="relative" ref={exportMenuRef}>
                  <button
                    type="button"
                    disabled={!data || visibleNodes.length === 0}
                    onClick={() => setExportOpen((v) => !v)}
                    className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 text-xs font-medium text-[#4c4134] transition hover:bg-[#f3ece0] disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5 text-[#935711]" />
                    <span>{mermaidCopiedNotice ? t("graph.mermaidCopied") : t("graph.exportMenu")}</span>
                    <ChevronDown className="h-3 w-3 text-[#746653]" />
                  </button>

                  {isExportOpen && (
                    <div className="absolute right-0 top-full z-40 mt-1.5 w-40 rounded-xl border border-[#cfc2ac] bg-[#faf6ee] p-1 shadow-lg">
                      <button
                        type="button"
                        onClick={handleExportSvg}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#2b241b] hover:bg-[#f3ece0]"
                      >
                        <Download className="h-3.5 w-3.5 text-[#935711]" />
                        <span>{t("graph.exportSvg")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportMermaid}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#2b241b] hover:bg-[#f3ece0]"
                      >
                        <Share2 className="h-3.5 w-3.5 text-[#935711]" />
                        <span>{t("graph.exportMermaid")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => setGraphInspectorCollapsed(!isGraphInspectorCollapsed)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#dfd5c3] bg-[#faf6ee] text-[#4c4134] transition hover:bg-[#f3ece0]"
              title={t("layout.toggleInspector")}
              aria-label={t("layout.toggleInspector")}
            >
              {isGraphInspectorCollapsed ? (
                <PanelRightOpen className="h-4 w-4 text-[#5f5242]" />
              ) : (
                <PanelRightClose className="h-4 w-4 text-[#5f5242]" />
              )}
            </button>
          </div>
        </div>

        {/* Genişletilebilir filtre çekmecesi */}
        {graphViewMode === "causal" && showFilters && (
          <div className="flex flex-wrap items-center gap-3 border-t border-[#dfd5c3]/80 bg-[#f3ece0]/75 px-4 py-2.5 text-xs">
            <div className="inline-flex items-center gap-1 rounded-lg border border-[#dfd5c3] bg-[#faf6ee] p-0.5">
              <span className="px-2 text-[11px] font-medium text-[#746653]">{t("graph.egoLabel")}</span>
              {([0, 1, 2] as const).map((depth) => (
                <button
                  key={depth}
                  type="button"
                  disabled={depth > 0 && !selectedVariableId}
                  onClick={() => setEgoDepth(depth)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-40 ${
                    egoDepth === depth
                      ? "bg-[#f7ebd4] text-[#7b460c] shadow-2xs"
                      : "text-[#5f5242] hover:text-[#2b241b]"
                  }`}
                >
                  {depth === 0 ? t("graph.egoOff") : depth === 1 ? t("graph.ego1Hop") : t("graph.ego2Hop")}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[#4c4134]">
              <span>{t("graph.minPapers")}</span>
              <input
                type="number"
                min={1}
                max={50}
                aria-label={t("graph.minPapersAria")}
                value={graphFilters.min_paper_count}
                onChange={(e) =>
                  setGraphFilters({ min_paper_count: Math.max(1, Number.parseInt(e.target.value || "1", 10)) })
                }
                className="w-14 rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2 py-1 text-xs tabular-nums text-[#2b241b]"
              />
            </label>

            <select
              aria-label={t("graph.directionAria")}
              value={graphFilters.direction ?? ""}
              onChange={(e) =>
                setGraphFilters({
                  direction: (e.target.value || null) as RelationshipDirection | null,
                })
              }
              className="rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2.5 py-1 text-xs text-[#2b241b]"
            >
              <option value="">{t("graph.allDirections")}</option>
              <option value="positive">{t("graph.dir.positive")}</option>
              <option value="negative">{t("graph.dir.negative")}</option>
              <option value="insignificant">{t("graph.dir.insignificant")}</option>
              <option value="mixed">{t("graph.dir.mixed")}</option>
              <option value="curvilinear">{t("graph.dir.curvilinear")}</option>
            </select>

            <div className="flex items-center gap-1 text-[#4c4134]">
              <span>{t("matrix.yearLabel")}</span>
              <input
                type="number"
                aria-label={t("graph.yearFromAria")}
                placeholder={t("matrix.yearMinPlaceholder")}
                value={graphFilters.year_from ?? ""}
                onChange={(e) =>
                  setGraphFilters({ year_from: e.target.value === "" ? null : Number.parseInt(e.target.value, 10) })
                }
                className="w-16 rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2 py-1 text-xs tabular-nums text-[#2b241b]"
              />
              <span>–</span>
              <input
                type="number"
                aria-label={t("graph.yearToAria")}
                placeholder={t("matrix.yearMaxPlaceholder")}
                value={graphFilters.year_to ?? ""}
                onChange={(e) =>
                  setGraphFilters({ year_to: e.target.value === "" ? null : Number.parseInt(e.target.value, 10) })
                }
                className="w-16 rounded-lg border border-[#cfc2ac] bg-[#faf6ee] px-2 py-1 text-xs tabular-nums text-[#2b241b]"
              />
            </div>

            <label className="inline-flex items-center gap-1.5 text-[#4c4134]">
              <span>{t("graph.timelineLabel")}</span>
              <input
                type="range"
                min={1995}
                max={2026}
                value={graphFilters.year_to ?? 2026}
                onChange={(e) => {
                  const yr = Number.parseInt(e.target.value, 10);
                  setGraphFilters({ year_to: yr >= 2026 ? null : yr });
                }}
                className="w-24 accent-[#935711]"
              />
              <span className="w-10 font-mono text-[11px] font-semibold tabular-nums text-[#2b241b]">
                {graphFilters.year_to ?? 2026}
              </span>
            </label>

            <button
              type="button"
              onClick={() => setGraphFilters({ showGaps: !graphFilters.showGaps })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                graphFilters.showGaps
                  ? "border-[#87b1b7] bg-[#e6eff0] text-[#20454e]"
                  : "border-[#dfd5c3] bg-[#faf6ee] text-[#5f5242]"
              }`}
            >
              <Sparkles className="h-3 w-3" />
              <span>{t("graph.showGaps")}</span>
            </button>

            <button
              type="button"
              onClick={() => setGraphFilters({ onlyContradictions: !graphFilters.onlyContradictions })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                graphFilters.onlyContradictions
                  ? "border-[#e7c87e] bg-[#faf0d7] text-[#613d0b]"
                  : "border-[#dfd5c3] bg-[#faf6ee] text-[#5f5242]"
              }`}
            >
              <GitCompareArrows className="h-3 w-3" />
              <span>{t("graph.onlyContradictions")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                resetGraphFilters();
                setEgoDepth(0);
                setNodeSearch("");
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#dfd5c3] bg-[#faf6ee] px-2.5 py-1 text-[11px] font-medium text-[#5f5242] hover:bg-[#efe7d8] hover:text-[#2b241b]"
            >
              <FilterX className="h-3 w-3" />
              <span>{t("graph.resetFilters")}</span>
            </button>
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-[#dfb3aa] bg-[#f7e9e6] px-4 py-2.5 text-xs text-[#6e2018]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#a13428]" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1">
          {graphViewMode === "neural" ? (
            <NeuralMapCanvas
              projectId={activeProjectId}
              onFocusCausalNode={(variableId) => {
                setGraphViewMode("causal");
                setSelectedVariableId(variableId);
                setGraphInspectorTab("node");
              }}
            />
          ) : graphQuery.isLoading ? (
            <div className="flex h-full items-center justify-center text-sm text-[#746653]">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#935711]" />
              {t("graph.loading")}
            </div>
          ) : !data || data.nodes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#dfd5c3] bg-[#faf6ee] shadow-xs">
                <GitFork className="h-6 w-6 text-[#935711]" />
              </div>
              <div className="font-academic text-base font-semibold text-[#2b241b]">{t("graph.emptyTitle")}</div>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#746653]">{t("graph.emptySubtitle")}</p>
            </div>
          ) : (
            <>
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                onNodeClick={handleNodeClick}
                onEdgeClick={handleEdgeClick}
                onPaneClick={clearSelection}
                fitView
                fitViewOptions={{ padding: 0.22 }}
                minZoom={0.2}
                maxZoom={2}
              >
                <Background variant={BackgroundVariant.Dots} color="#d6c9b4" gap={22} size={1.2} />
                <Controls position="bottom-left" showInteractive={false} />
                <MiniMap
                  position="bottom-right"
                  pannable
                  zoomable
                  className="hidden xl:block !h-24 !w-36"
                  nodeColor={(n) => (n.selected ? "#935711" : "#c7b9a2")}
                />
              </ReactFlow>

              {/* Üst-sol gösterge şeridi (Controls ile çakışmaz) */}
              <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-3 rounded-full border border-[#dfd5c3] bg-[#faf6ee]/95 px-3.5 py-1.5 text-[11px] text-[#5f5242] shadow-xs backdrop-blur-xs">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#2f6842]" /> {t("graph.legend.positive")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#a13428]" /> {t("graph.legend.negative")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#746653]" /> {t("graph.legend.insignificant")}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#774b0d]">
                  <span className="h-2 w-2 rounded-full bg-[#b07817]" /> {t("graph.legend.contradiction")}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#20454e]">
                  <span className="h-2 w-2 rounded-full bg-[#2f6773]" /> {t("graph.legend.gap")}
                </span>
              </div>

              {/* Üst-sağ seçim temizleme veya kullanım ipucu */}
              <div className="absolute right-3 top-3 z-10">
                {hasSelection ? (
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#cca059] bg-[#faf6ee]/95 px-3 py-1.5 text-[11px] font-medium text-[#7b460c] shadow-xs backdrop-blur-xs transition hover:bg-[#f7ebd4]"
                  >
                    <X className="h-3 w-3" />
                    <span>{t("graph.clearSelection")}</span>
                  </button>
                ) : (
                  <div className="pointer-events-none hidden rounded-full border border-[#dfd5c3] bg-[#faf6ee]/90 px-3 py-1.5 text-[11px] text-[#746653] shadow-2xs backdrop-blur-xs 2xl:block">
                    {t("graph.canvasHint")}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {!isGraphInspectorCollapsed && (
          <>
            <ResizeHandle
              side="right"
              ariaLabel={t("layout.resizeInspector")}
              onResize={(dx) => setGraphInspectorWidth(graphInspectorWidth + dx)}
              onReset={() => setGraphInspectorWidth(340)}
            />
            <aside
              style={{ width: graphInspectorWidth }}
              className="flex min-w-[270px] max-w-[36vw] shrink-0 flex-col border-l border-[#dfd5c3] bg-[#faf6ee]"
            >
              <div className="border-b border-[#dfd5c3] p-2">
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#efe7d8] p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setGraphInspectorTab("contradictions")}
                    className={`truncate rounded-lg px-2 py-1.5 transition ${
                      graphInspectorTab === "contradictions"
                        ? "bg-[#faf6ee] text-[#774b0d] shadow-xs"
                        : "text-[#5f5242] hover:text-[#2b241b]"
                    }`}
                  >
                    {t("graph.tab.contradictions", { count: data?.contradictions.length ?? 0 })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGraphInspectorTab("gaps")}
                    className={`truncate rounded-lg px-2 py-1.5 transition ${
                      graphInspectorTab === "gaps"
                        ? "bg-[#faf6ee] text-[#20454e] shadow-xs"
                        : "text-[#5f5242] hover:text-[#2b241b]"
                    }`}
                  >
                    {t("graph.tab.gaps", { count: data?.gaps.length ?? 0 })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGraphInspectorTab("node")}
                    className={`truncate rounded-lg px-2 py-1.5 transition ${
                      graphInspectorTab === "node"
                        ? "bg-[#faf6ee] text-[#7b460c] shadow-xs"
                        : "text-[#5f5242] hover:text-[#2b241b]"
                    }`}
                  >
                    {t("graph.tab.node")}
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4">
                {graphInspectorTab === "contradictions" && (
                  <div className="space-y-4">
                    {!data || data.contradictions.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[#cfc2ac] bg-[#f3ece0]/50 p-6 text-center text-xs leading-relaxed text-[#746653]">
                        {t("graph.contradictionsEmpty")}
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#746653]">
                            {t("graph.contradictionClusters")}
                          </div>
                          {data.contradictions.map((cluster) => {
                            const active = selectedContradiction?.edge_key === cluster.edge_key;
                            return (
                              <button
                                key={cluster.edge_key}
                                type="button"
                                onClick={() => setSelectedEdgeKey(cluster.edge_key)}
                                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                                  active
                                    ? "border-[#cca059] bg-[#faf0d7]/80 font-semibold text-[#4c2f09] shadow-2xs"
                                    : "border-[#dfd5c3] bg-[#fcf9f3] text-[#2b241b] hover:bg-[#f3ece0]"
                                }`}
                              >
                                <span className="truncate">
                                  {cluster.source_label} → {cluster.target_label}
                                </span>
                                <span className="ml-2 shrink-0 rounded-full bg-[#f4e1b3] px-2 py-0.5 text-[10px] font-semibold text-[#613d0b] tabular-nums">
                                  {t("graph.findingsCount", { count: cluster.opposing_sides.length })}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {selectedContradiction && <ContradictionComparisonPanel cluster={selectedContradiction} />}
                        {selectedEdgeKey && (
                          <ForestPlotCard edgeKey={selectedEdgeKey} projectId={activeProjectId} />
                        )}
                      </>
                    )}
                  </div>
                )}

                {graphInspectorTab === "gaps" && (
                  <div className="space-y-3">
                    {!data || data.gaps.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[#cfc2ac] bg-[#f3ece0]/50 p-6 text-center text-xs leading-relaxed text-[#746653]">
                        {t("graph.gapsEmpty")}
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2.5">
                          {data.gaps.map((gap) => {
                            const isSelected =
                              selectedGapPair &&
                              selectedGapPair[0] === gap.source_variable_id &&
                              selectedGapPair[1] === gap.target_variable_id;
                            return (
                              <div
                                key={`${gap.source_variable_id}::${gap.target_variable_id}`}
                                onClick={() =>
                                  setSelectedGapPair([gap.source_variable_id, gap.target_variable_id])
                                }
                                className={`cursor-pointer rounded-2xl border p-3.5 text-left text-xs transition ${
                                  isSelected
                                    ? "border-[#5a919a] bg-[#e6eff0]/75 shadow-xs"
                                    : "border-[#dfd5c3] bg-[#fcf9f3] hover:border-[#87b1b7] hover:bg-[#f3ece0]/70"
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-semibold text-[#2b241b]">
                                    {gap.source_label} ↔ {gap.target_label}
                                  </span>
                                  <span className="shrink-0 rounded-full border border-[#b1cdd1] bg-[#e6eff0] px-2 py-0.5 text-[11px] font-semibold text-[#20454e] tabular-nums">
                                    {t("graph.gapScoreBadge", {
                                      score: formatNumber(gap.gap_score, {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      }),
                                    })}
                                  </span>
                                </div>
                                <div className="mt-1.5 flex gap-3 text-[11px] text-[#5f5242] tabular-nums">
                                  <span>{t("graph.gapNeighbors", { count: gap.co_occurrence_neighbors })}</span>
                                  <span>{t("graph.gapDirectStudies", { count: gap.direct_study_count })}</span>
                                </div>
                                <p className="mt-1.5 text-[11px] leading-relaxed text-[#5f5242]">{gap.rationale}</p>
                                <div className="mt-2.5 flex justify-end">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedGapPair([gap.source_variable_id, gap.target_variable_id]);
                                      proposalMutation.mutate([
                                        gap.source_variable_id,
                                        gap.target_variable_id,
                                      ]);
                                    }}
                                    disabled={proposalMutation.isPending}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfc088] bg-[#f7ebd4] px-2.5 py-1 text-[11px] font-medium text-[#7b460c] transition hover:bg-[#efdcb7]"
                                  >
                                    <Lightbulb className="h-3 w-3" />
                                    <span>{t("gapProposal.button")}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {proposalMutation.isPending && (
                          <div className="flex items-center gap-2 rounded-2xl border border-[#dfd5c3] bg-[#f3ece0]/70 p-3 text-xs text-[#5f5242]">
                            <Loader2 className="h-4 w-4 animate-spin text-[#935711]" />
                            <span>{t("gapProposal.loading")}</span>
                          </div>
                        )}

                        {gapProposal && (
                          <div className="space-y-3 rounded-2xl border border-[#cca059] bg-[#f7ebd4]/45 p-3.5 text-xs">
                            <div className="font-semibold text-[#4f2c08]">
                              {gapProposal.source_label} → {gapProposal.target_label}
                            </div>

                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#746653]">
                                {t("gapProposal.rqs")}
                              </div>
                              <ul className="mt-1 space-y-1 text-[11px] text-[#2b241b]">
                                {gapProposal.research_questions.map((q) => (
                                  <li key={q}>• {q}</li>
                                ))}
                              </ul>
                            </div>

                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#746653]">
                                {t("gapProposal.hypotheses")}
                              </div>
                              <div className="mt-1 space-y-1.5">
                                {gapProposal.hypotheses.map((h) => (
                                  <div key={h.code} className="rounded-xl border border-[#dfd5c3] bg-[#faf6ee] p-2.5 text-[11px]">
                                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#2b241b]">
                                      <span className="rounded-md bg-[#f7ebd4] px-1.5 py-0.5 text-[10px] text-[#7b460c]">
                                        {h.code}
                                      </span>
                                      <span>{h.statement}</span>
                                    </div>
                                    {h.mediator_or_moderator && (
                                      <span className="mt-1 inline-block rounded-md bg-[#e6eff0] px-1.5 py-0.5 text-[10px] font-medium text-[#20454e]">
                                        {t("gapProposal.mediatorTag", { name: h.mediator_or_moderator })}
                                      </span>
                                    )}
                                    <p className="mt-1 text-[#5f5242]">{h.rationale}</p>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#746653]">
                                {t("gapProposal.method")}
                              </div>
                              <p className="mt-1 text-[11px] leading-relaxed text-[#4c4134]">{gapProposal.suggested_methodology}</p>
                            </div>

                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#746653]">
                                {t("gapProposal.scales", { count: gapProposal.recommended_scales.length })}
                              </div>
                              {gapProposal.recommended_scales.length === 0 ? (
                                <p className="mt-1 text-[11px] text-[#746653]">{t("gapProposal.noScales")}</p>
                              ) : (
                                <ul className="mt-1 space-y-1">
                                  {gapProposal.recommended_scales.map((sc) => (
                                    <li
                                      key={sc.scale_id}
                                      className="flex items-center justify-between gap-2 rounded-xl border border-[#dfd5c3] bg-[#faf6ee] px-2.5 py-1.5 text-[11px]"
                                    >
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[#2b241b]">{sc.scale_name}</div>
                                        <div className="text-[10px] text-[#746653]">
                                          {sc.variable_label} · α={sc.cronbach_alpha !== null ? sc.cronbach_alpha.toFixed(2) : "—"}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openPdfAtPage(sc.paper_id, sc.page_number, sc.scale_name, sc.paper_title)
                                        }
                                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#dfd5c3] bg-[#f3ece0] px-1.5 py-0.5 text-[10px] font-semibold text-[#7b460c]"
                                      >
                                        <FileText className="h-3 w-3" />
                                        <span>{t("common.pageShort", { page: sc.page_number })}</span>
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <button
                              type="button"
                              disabled={createDraftFromProposalMutation.isPending}
                              onClick={() => createDraftFromProposalMutation.mutate(gapProposal)}
                              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#935711] px-3 py-2 text-xs font-medium text-[#fffdf8] transition hover:bg-[#7b460c] disabled:opacity-50"
                            >
                              <FilePlus2 className="h-3.5 w-3.5" />
                              <span>{t("gapProposal.createDraft")}</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {graphInspectorTab === "node" && (
                  <div className="space-y-4">
                    {selectedEdgeKey && (
                      <ForestPlotCard edgeKey={selectedEdgeKey} projectId={activeProjectId} />
                    )}
                    {!selectedNode ? (
                      <div className="rounded-2xl border border-dashed border-[#cfc2ac] bg-[#f3ece0]/50 p-6 text-center text-xs leading-relaxed text-[#746653]">
                        {t("graph.nodeEmpty")}
                      </div>
                    ) : (
                      <div className="space-y-4 text-xs">
                        <div className="rounded-2xl border border-[#dfd5c3] bg-[#fcf9f3] p-4 shadow-2xs">
                          <div className="font-academic text-base font-semibold text-[#2b241b]">
                            {selectedNode.display_label}
                          </div>
                          {selectedNode.canonical_name !== selectedNode.display_label && (
                            <div className="mt-0.5 text-[11px] text-[#746653]">{selectedNode.canonical_name}</div>
                          )}

                          <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                            <div className="rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/65 px-3 py-2">
                              <div className="text-[10px] text-[#746653]">{t("graph.nodePaperCount")}</div>
                              <div className="mt-0.5 text-sm font-semibold text-[#2b241b]">
                                {formatNumber(selectedNode.paper_count)}
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/65 px-3 py-2">
                              <div className="text-[10px] text-[#746653]">{t("graph.nodeCentrality")}</div>
                              <div className="mt-0.5 text-sm font-semibold text-[#2b241b]">
                                {formatNumber(selectedNode.degree_centrality, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {selectedNode.roles_seen.map((role) => (
                              <span
                                key={role}
                                className="rounded-full border border-[#dfc088] bg-[#f7ebd4]/80 px-2.5 py-0.5 text-[11px] font-medium text-[#7b460c]"
                              >
                                {t(`paperDrawer.role.${role}`)}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-2">
                          <button
                            type="button"
                            onClick={() => focusVariableInMatrix(selectedNode.variable_id)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#935711] px-3 py-2 text-xs font-medium text-[#fffdf8] transition hover:bg-[#7b460c]"
                          >
                            <Table2 className="h-3.5 w-3.5" />
                            <span>{t("graph.filterInMatrix")}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setMergeOpen(true)}
                            disabled={!data || data.nodes.length < 2}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#dfd5c3] bg-[#faf6ee] px-3 py-2 text-xs font-medium text-[#4c4134] transition hover:bg-[#f3ece0] disabled:opacity-40"
                          >
                            <Merge className="h-3.5 w-3.5 text-[#935711]" />
                            <span>{t("graph.mergeIntoThis")}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      <VariableMergeModal
        isOpen={isMergeOpen}
        onClose={() => setMergeOpen(false)}
        nodes={data?.nodes ?? []}
        defaultTargetId={selectedNode?.variable_id ?? null}
      />
    </div>
  );
}
