import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Brain,
  FileText,
  GitFork,
  Loader2,
  Maximize2,
  RotateCcw,
  Search,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { computeNeuralLayout } from "@/features/graph-map/neuralLayout";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { NeuralNode, NeuralSynapse } from "@/types/contracts";

interface NeuralMapCanvasProps {
  projectId: string | null;
  onFocusCausalNode: (variableId: string) => void;
}

const NODE_PALETTE = {
  concept: {
    fill: "url(#neuralGradConcept)",
    solid: "#935711",
    stroke: "#65380a",
    halo: "#efdcb7",
    badge: "border-[#dfc088] bg-[#f7ebd4] text-[#7b460c]",
  },
  paper: {
    fill: "url(#neuralGradPaper)",
    solid: "#2f6773",
    stroke: "#20454e",
    halo: "#d2e2e4",
    badge: "border-[#b1cdd1] bg-[#e6eff0] text-[#20454e]",
  },
  claim: {
    fill: "url(#neuralGradClaim)",
    solid: "#6d4c7d",
    stroke: "#4a3256",
    halo: "#efeaf2",
    badge: "border-[#c4b5d1] bg-[#efeaf2] text-[#4a3256]",
  },
};

function synapseStroke(syn: NeuralSynapse): string {
  if (syn.has_contradiction) return "#b07817";
  if (syn.kind === "semantic_bridge") return "#b88132";
  if (syn.kind === "supports_claim") return "#876c9d";
  if (syn.kind === "mentions") return "#b8ab96";
  if (syn.direction === "positive") return "#2f6842";
  if (syn.direction === "negative") return "#a13428";
  return "#746653";
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;
}

export function NeuralMapCanvas({ projectId, onFocusCausalNode }: NeuralMapCanvasProps) {
  const { t, locale } = useI18n();
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);

  const [showPapers, setShowPapers] = useState(true);
  const [showClaims, setShowClaims] = useState(true);
  const [showSemantic, setShowSemantic] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; startPanX: number; startPanY: number; moved: boolean } | null>(
    null,
  );

  const neuralQuery = useQuery({
    queryKey: ["neural-map", locale, projectId, showClaims],
    queryFn: () =>
      apiClient.getNeuralMap({
        project_id: projectId,
        include_claims: showClaims,
      }),
  });

  const data = neuralQuery.data;

  const visibleNodes = useMemo(() => {
    if (!data) return [];
    return data.nodes.filter((n) => {
      if (n.kind === "paper" && !showPapers) return false;
      if (n.kind === "claim" && (!showClaims || !showPapers)) return false;
      return true;
    });
  }, [data, showClaims, showPapers]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleSynapses = useMemo(() => {
    if (!data) return [];
    return data.synapses.filter((s) => {
      if (s.kind === "semantic_bridge" && !showSemantic) return false;
      return visibleNodeIds.has(s.source) && visibleNodeIds.has(s.target);
    });
  }, [data, showSemantic, visibleNodeIds]);

  const positioned = useMemo(
    () => computeNeuralLayout(visibleNodes, visibleSynapses),
    [visibleNodes, visibleSynapses],
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return visibleNodes
      .filter(
        (n) =>
          n.label.toLowerCase().includes(q) ||
          (n.subtitle && n.subtitle.toLowerCase().includes(q)),
      )
      .slice(0, 6);
  }, [visibleNodes, searchQuery]);

  // Sinaptik ateşleme: seçili (veya imleç altındaki) nörondan 1. ve 2. derece bağlantılar
  const activeFocalId = selectedNodeId ?? hoveredNodeId;

  const impulse = useMemo(() => {
    if (!selectedNodeId || !visibleNodeIds.has(selectedNodeId)) {
      return null;
    }
    const adj = new Map<string, Set<string>>();
    for (const s of visibleSynapses) {
      if (!adj.has(s.source)) adj.set(s.source, new Set());
      if (!adj.has(s.target)) adj.set(s.target, new Set());
      adj.get(s.source)!.add(s.target);
      adj.get(s.target)!.add(s.source);
    }
    const hop1 = adj.get(selectedNodeId) ?? new Set<string>();
    const hop2 = new Set<string>();
    for (const n1 of hop1) {
      for (const n2 of adj.get(n1) ?? []) {
        if (n2 !== selectedNodeId && !hop1.has(n2)) {
          hop2.add(n2);
        }
      }
    }
    const activeSynapses = new Set<string>();
    for (const s of visibleSynapses) {
      const touchesRoot = s.source === selectedNodeId || s.target === selectedNodeId;
      const touchesHop1 =
        (hop1.has(s.source) && hop2.has(s.target)) ||
        (hop2.has(s.source) && hop1.has(s.target)) ||
        (hop1.has(s.source) && hop1.has(s.target));
      if (touchesRoot || touchesHop1) {
        activeSynapses.add(s.id);
      }
    }
    return { hop1, hop2, activeSynapses };
  }, [selectedNodeId, visibleNodeIds, visibleSynapses]);

  const hoverNeighborhood = useMemo(() => {
    if (!hoveredNodeId || selectedNodeId || !visibleNodeIds.has(hoveredNodeId)) return null;
    const neighbors = new Set<string>([hoveredNodeId]);
    const activeSynapses = new Set<string>();
    for (const s of visibleSynapses) {
      if (s.source === hoveredNodeId) {
        neighbors.add(s.target);
        activeSynapses.add(s.id);
      } else if (s.target === hoveredNodeId) {
        neighbors.add(s.source);
        activeSynapses.add(s.id);
      }
    }
    return { neighbors, activeSynapses };
  }, [hoveredNodeId, selectedNodeId, visibleNodeIds, visibleSynapses]);

  const selectedNode: NeuralNode | null = useMemo(
    () => (selectedNodeId ? visibleNodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [selectedNodeId, visibleNodes],
  );

  const focusNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    const pt = positioned[nodeId];
    if (pt) {
      setPan({ x: -pt.x * 0.45, y: -pt.y * 0.45 });
    }
    setSearchQuery("");
  };

  if (neuralQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#f3ece0] text-sm text-[#746653]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#935711]" />
        <span>{t("neural.loading")}</span>
      </div>
    );
  }

  if (neuralQuery.isError) {
    return (
      <div className="m-6 rounded-2xl border border-[#dfb3aa] bg-[#f7e9e6] p-4 text-xs text-[#6e2018]">
        {neuralQuery.error instanceof ApiClientError
          ? `${neuralQuery.error.error_code}: ${neuralQuery.error.message}`
          : t("graph.loadFailed")}
      </div>
    );
  }

  if (!data || visibleNodes.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[#f3ece0] p-8 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#dfd5c3] bg-[#faf6ee] shadow-xs">
          <Brain className="h-6 w-6 text-[#935711]" />
        </div>
        <div className="font-academic text-base font-semibold text-[#2b241b]">{t("neural.emptyTitle")}</div>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#746653]">{t("neural.emptySubtitle")}</p>
      </div>
    );
  }

  const vbWidth = 1360 / zoom;
  const vbHeight = 840 / zoom;
  const vbX = -vbWidth / 2 - pan.x;
  const vbY = -vbHeight / 2 - pan.y;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#f4ede0]">
      {/* Üst-sol yüzer katman ve arama paneli */}
      <div className="absolute left-3 top-3 z-10 flex max-w-[calc(100%-180px)] flex-wrap items-center gap-1.5 rounded-2xl border border-[#dfd5c3] bg-[#faf6ee]/95 px-2.5 py-2 text-[11px] shadow-sm backdrop-blur-xs">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#968772]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchMatches.length > 0) {
                focusNode(searchMatches[0].id);
              } else if (e.key === "Escape") {
                setSearchQuery("");
              }
            }}
            placeholder={t("neural.searchPlaceholder")}
            className="h-7 w-44 rounded-lg border border-[#dfd5c3] bg-[#f3ece0]/75 pl-7 pr-6 text-xs text-[#2b241b] placeholder:text-[#968772] focus:border-[#935711] focus:bg-[#faf6ee] focus:outline-none sm:w-52"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label={t("common.close")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#968772] hover:text-[#2b241b]"
            >
              <X className="h-3 w-3" />
            </button>
          )}

          {searchMatches.length > 0 && (
            <div className="absolute left-0 top-full z-30 mt-1.5 w-64 rounded-xl border border-[#cfc2ac] bg-[#faf6ee] p-1 shadow-lg">
              {searchMatches.map((match) => (
                <button
                  key={match.id}
                  type="button"
                  onClick={() => focusNode(match.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#2b241b] hover:bg-[#f7ebd4]"
                >
                  <span className="truncate font-medium">{match.label}</span>
                  <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${NODE_PALETTE[match.kind].badge}`}>
                    {t(`neural.legend.${match.kind}`)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span className="hidden h-4 w-px bg-[#dfd5c3] sm:inline-block" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setShowPapers((v) => !v)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium transition ${
            showPapers
              ? "border-[#87b1b7] bg-[#e6eff0] text-[#20454e]"
              : "border-[#dfd5c3] bg-[#faf6ee] text-[#746653] hover:text-[#2b241b]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#2f6773]" aria-hidden="true" />
          {t("neural.layer.papers")}
        </button>

        <button
          type="button"
          onClick={() => setShowClaims((v) => !v)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium transition ${
            showClaims && showPapers
              ? "border-[#c4b5d1] bg-[#efeaf2] text-[#4a3256]"
              : "border-[#dfd5c3] bg-[#faf6ee] text-[#746653] hover:text-[#2b241b]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#6d4c7d]" aria-hidden="true" />
          {t("neural.layer.claims")}
        </button>

        <button
          type="button"
          onClick={() => setShowSemantic((v) => !v)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium transition ${
            showSemantic
              ? "border-[#dfc088] bg-[#f7ebd4] text-[#7b460c]"
              : "border-[#dfd5c3] bg-[#faf6ee] text-[#746653] hover:text-[#2b241b]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#b88132]" aria-hidden="true" />
          {t("neural.layer.semantic")}
        </button>

        {selectedNodeId && (
          <button
            type="button"
            onClick={() => setSelectedNodeId(null)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-[#e7c87e] bg-[#faf0d7] px-2.5 font-semibold text-[#613d0b] transition hover:bg-[#f4e1b3]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t("neural.resetSelection")}</span>
          </button>
        )}
      </div>

      {/* Üst-sağ yakınlaştırma kontrolleri */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-2xl border border-[#dfd5c3] bg-[#faf6ee]/95 p-1 shadow-sm backdrop-blur-xs">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.2).toFixed(2))))}
          className="rounded-lg p-1.5 text-[#5f5242] transition hover:bg-[#efe7d8] hover:text-[#2b241b]"
          title={t("pdfReader.zoomOut")}
          aria-label={t("pdfReader.zoomOut")}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-10 px-1 text-center font-mono text-[11px] font-semibold text-[#4c4134] tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
          className="rounded-lg p-1.5 text-[#5f5242] transition hover:bg-[#efe7d8] hover:text-[#2b241b]"
          title={t("pdfReader.zoomIn")}
          aria-label={t("pdfReader.zoomIn")}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          className="rounded-lg p-1.5 text-[#5f5242] transition hover:bg-[#efe7d8] hover:text-[#2b241b]"
          title={t("neural.zoomReset")}
          aria-label={t("neural.zoomReset")}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <svg
        aria-label={t("graph.mode.neural")}
        viewBox={`${vbX} ${vbY} ${vbWidth} ${vbHeight}`}
        className="h-full w-full cursor-grab select-none active:cursor-grabbing"
        onWheel={(e) => {
          const factor = e.deltaY < 0 ? 1.1 : 0.91;
          setZoom((z) => Math.max(0.45, Math.min(2.6, Number((z * factor).toFixed(2)))));
        }}
        onMouseDown={(e) => {
          const tag = (e.target as Element).tagName.toLowerCase();
          if (tag === "svg" || tag === "rect" || tag === "circle") {
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              startPanX: pan.x,
              startPanY: pan.y,
              moved: false,
            };
          }
        }}
        onMouseMove={(e) => {
          if (!dragRef.current) return;
          const rawDx = e.clientX - dragRef.current.x;
          const rawDy = e.clientY - dragRef.current.y;
          if (Math.hypot(rawDx, rawDy) > 3) {
            dragRef.current.moved = true;
          }
          setPan({
            x: dragRef.current.startPanX + rawDx / zoom,
            y: dragRef.current.startPanY + rawDy / zoom,
          });
        }}
        onMouseUp={(e) => {
          if (dragRef.current && !dragRef.current.moved && (e.target as Element).tagName.toLowerCase() === "svg") {
            setSelectedNodeId(null);
          }
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
          setHoveredNodeId(null);
        }}
      >
        <defs>
          <radialGradient id="neuralCanvasBg" cx="50%" cy="48%" r="65%">
            <stop offset="0%" stopColor="#fcf8f0" />
            <stop offset="100%" stopColor="#eee4d2" />
          </radialGradient>
          <radialGradient id="neuralGradConcept" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#c48a3a" />
            <stop offset="100%" stopColor="#854d0e" />
          </radialGradient>
          <radialGradient id="neuralGradPaper" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#4c8c99" />
            <stop offset="100%" stopColor="#26545e" />
          </radialGradient>
          <radialGradient id="neuralGradClaim" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#8f6ea1" />
            <stop offset="100%" stopColor="#5b3e69" />
          </radialGradient>
          <filter id="neuralGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="2" stdDeviation="4" floodColor="#65380a" floodOpacity="0.24" />
          </filter>
        </defs>

        <rect x={vbX - 400} y={vbY - 400} width={vbWidth + 800} height={vbHeight + 800} fill="url(#neuralCanvasBg)" />

        {/* Organik parşömen rehber halkaları */}
        <circle cx={0} cy={0} r={215} fill="none" stroke="#ddd1bc" strokeDasharray="4 7" strokeWidth={1.1} opacity={0.85} />
        <circle cx={0} cy={0} r={395} fill="none" stroke="#ddd1bc" strokeDasharray="4 7" strokeWidth={1.1} opacity={0.75} />

        {/* Sinapslar (akson bağlantıları) */}
        <g>
          {visibleSynapses.map((syn) => {
            const p1 = positioned[syn.source];
            const p2 = positioned[syn.target];
            if (!p1 || !p2) return null;

            const isFiring = impulse
              ? impulse.activeSynapses.has(syn.id)
              : hoverNeighborhood
                ? hoverNeighborhood.activeSynapses.has(syn.id)
                : false;
            const dimmed =
              (impulse !== null && !isFiring) || (hoverNeighborhood !== null && !isFiring);

            const mx = (p1.x + p2.x) / 2;
            const my = (p1.y + p2.y) / 2;
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const curveFactor = syn.kind === "semantic_bridge" ? 0.16 : 0.08;
            const cx = mx - dy * curveFactor;
            const cy = my + dx * curveFactor;
            const dAttr = `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`;

            return (
              <path
                key={syn.id}
                d={dAttr}
                fill="none"
                stroke={synapseStroke(syn)}
                strokeLinecap="round"
                strokeWidth={
                  isFiring
                    ? 2.8 + syn.weight
                    : syn.kind === "causal"
                      ? 2.0
                      : syn.kind === "semantic_bridge"
                        ? 1.6
                        : 1.15
                }
                strokeDasharray={
                  syn.kind === "semantic_bridge"
                    ? "6 4"
                    : syn.kind === "supports_claim"
                      ? "2.5 3.5"
                      : undefined
                }
                strokeOpacity={dimmed ? 0.14 : isFiring ? 0.96 : 0.62}
              />
            );
          })}
        </g>

        {/* Nöronlar */}
        <g>
          {visibleNodes.map((node) => {
            const pt = positioned[node.id];
            if (!pt) return null;
            const pal = NODE_PALETTE[node.kind];
            const isSelected = selectedNodeId === node.id;
            const isHovered = hoveredNodeId === node.id;
            const isHop1 = impulse?.hop1.has(node.id) ?? false;
            const isHop2 = impulse?.hop2.has(node.id) ?? false;
            const isHoverNeighbor = hoverNeighborhood?.neighbors.has(node.id) ?? false;
            const dimmed =
              (impulse !== null && !isSelected && !isHop1 && !isHop2) ||
              (hoverNeighborhood !== null && !isHoverNeighbor);
            const showLabel =
              node.kind === "concept" ||
              (node.kind === "paper" && zoom >= 0.72) ||
              isSelected ||
              isHovered ||
              isHop1 ||
              isHoverNeighbor;

            return (
              <g
                key={node.id}
                transform={`translate(${pt.x}, ${pt.y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                }}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                style={{
                  cursor: "pointer",
                  opacity: dimmed ? 0.22 : 1,
                  transition: "opacity 160ms ease",
                }}
                role="button"
                aria-label={node.label}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                  }
                }}
              >
                {(isSelected || isHovered || isHop1) && (
                  <circle
                    r={pt.radius + (isSelected ? 10 : isHovered ? 7 : 6)}
                    fill={pal.halo}
                    fillOpacity={isSelected ? 0.9 : 0.65}
                  />
                )}
                <circle
                  r={pt.radius}
                  fill={pal.fill}
                  stroke={isSelected || isHovered ? "#2b241b" : pal.stroke}
                  strokeWidth={isSelected ? 2.6 : isHovered ? 2.2 : 1.5}
                  filter={isSelected || isHovered || activeFocalId === node.id ? "url(#neuralGlow)" : undefined}
                />
                {showLabel && (
                  <text
                    y={pt.radius + 14}
                    textAnchor="middle"
                    fill="#2b241b"
                    stroke="#faf6ee"
                    strokeWidth={4.5}
                    strokeLinejoin="round"
                    style={{ paintOrder: "stroke" }}
                    fontSize={node.kind === "concept" ? 11.2 : 9.8}
                    fontWeight={node.kind === "concept" || isSelected || isHovered ? 600 : 500}
                  >
                    {truncateLabel(
                      node.label,
                      isSelected || isHovered ? 38 : node.kind === "concept" ? 26 : 22,
                    )}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Alt-sol kompakt gösterge ve istatistik şeridi */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-365px)] flex-wrap items-center gap-2.5 rounded-full border border-[#dfd5c3] bg-[#faf6ee]/95 px-3.5 py-1.5 text-[11px] text-[#5f5242] shadow-xs backdrop-blur-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#2b241b]">
          <span className="h-2 w-2 rounded-full bg-[#935711]" /> {t("neural.legend.concept")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#2f6773]" /> {t("neural.legend.paper")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#6d4c7d]" /> {t("neural.legend.claim")}
        </span>
        <span className="hidden h-3 w-px bg-[#dfd5c3] md:inline-block" />
        <span className="text-[#4c4134] tabular-nums">
          {t("neural.statsSummary", {
            concepts: data.stats.concept_count,
            papers: data.stats.paper_count,
            claims: data.stats.claim_count,
            bridges: data.stats.semantic_bridges,
          })}
        </span>
      </div>

      {/* Alt-sağ seçili nöron bilgi kartı veya yönlendirme ipucu */}
      {selectedNode ? (
        <div className="absolute bottom-3 right-3 z-10 w-[340px] max-w-[calc(100%-24px)] rounded-2xl border border-[#d6cab5] bg-[#faf6ee]/98 p-4 text-xs shadow-lg backdrop-blur-xs">
          <div className="flex items-center justify-between gap-2">
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${NODE_PALETTE[selectedNode.kind].badge}`}>
              {t(`neural.kind.${selectedNode.kind}`)}
            </span>
            <div className="flex items-center gap-1.5">
              {selectedNode.year && (
                <span className="rounded-md bg-[#efe7d8] px-1.5 py-0.5 font-mono text-[10px] text-[#5f5242]">
                  {selectedNode.year}
                </span>
              )}
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label={t("common.close")}
                className="rounded-lg p-1 text-[#746653] transition hover:bg-[#efe7d8] hover:text-[#2b241b]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-2 font-academic text-sm font-semibold leading-snug text-[#2b241b]">
            {selectedNode.label}
          </div>
          {selectedNode.subtitle && (
            <div className="mt-0.5 text-[11px] text-[#746653]">{selectedNode.subtitle}</div>
          )}

          {impulse && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-[#dfc088] bg-[#f7ebd4]/70 px-2.5 py-1.5 text-[11px] font-medium text-[#7b460c]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#935711]" />
              <span>{t("neural.firingSummary", { hop1: impulse.hop1.size, hop2: impulse.hop2.size })}</span>
            </div>
          )}

          {selectedNode.quote_snippet && (
            <p className="mt-2.5 line-clamp-3 border-l-2 border-[#cca059] pl-2.5 text-[11px] italic leading-relaxed text-[#5f5242]">
              “{selectedNode.quote_snippet}”
            </p>
          )}

          <div className="mt-3 flex flex-wrap gap-1.5">
            {selectedNode.variable_id && (
              <button
                type="button"
                onClick={() => onFocusCausalNode(selectedNode.variable_id!)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#935711] px-2.5 py-1.5 text-[11px] font-medium text-[#fffdf8] transition hover:bg-[#7b460c]"
              >
                <GitFork className="h-3 w-3" />
                <span>{t("neural.focusCausalNode")}</span>
              </button>
            )}
            {selectedNode.paper_id && (
              <button
                type="button"
                onClick={() => focusPaperDetail(selectedNode.paper_id!)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#dfd5c3] bg-[#f3ece0] px-2.5 py-1.5 text-[11px] font-medium text-[#2b241b] transition hover:bg-[#ece3d2]"
              >
                <BookOpen className="h-3 w-3 text-[#935711]" />
                <span>{t("neural.openPaperDetail")}</span>
              </button>
            )}
            {selectedNode.paper_id && selectedNode.page_number && (
              <button
                type="button"
                onClick={() =>
                  openPdfAtPage(
                    selectedNode.paper_id!,
                    selectedNode.page_number!,
                    selectedNode.quote_snippet ?? selectedNode.label,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#dfc088] bg-[#f7ebd4] px-2.5 py-1.5 text-[11px] font-medium text-[#7b460c] transition hover:bg-[#efdcb7]"
              >
                <FileText className="h-3 w-3" />
                <span>{t("neural.openSourcePdf", { page: selectedNode.page_number })}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-3 right-3 z-10 hidden max-w-sm rounded-full border border-[#dfd5c3] bg-[#faf6ee]/90 px-3.5 py-1.5 text-[11px] text-[#746653] shadow-2xs backdrop-blur-xs lg:block">
          {t("neural.clickHint")}
        </div>
      )}
    </div>
  );
}
