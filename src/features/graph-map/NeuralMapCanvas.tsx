import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Brain,
  FileText,
  GitFork,
  Loader2,
  RotateCcw,
  Sparkles,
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
  concept: { fill: "#935711", stroke: "#65380a", halo: "#efdcb7", text: "#faf6ee" },
  paper: { fill: "#2f6773", stroke: "#20454e", halo: "#d2e2e4", text: "#faf6ee" },
  claim: { fill: "#6d4c7d", stroke: "#4a3256", halo: "#efeaf2", text: "#faf6ee" },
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
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; startPanX: number; startPanY: number } | null>(null);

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

  // Sinaptik ateşleme: seçilen nörondan 1. ve 2. derece bağlantıları hesapla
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

  const selectedNode: NeuralNode | null = useMemo(
    () => (selectedNodeId ? visibleNodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [selectedNodeId, visibleNodes],
  );

  if (neuralQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-600" />
        <span>{t("neural.loading")}</span>
      </div>
    );
  }

  if (neuralQuery.isError) {
    return (
      <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
        {neuralQuery.error instanceof ApiClientError
          ? `${neuralQuery.error.error_code}: ${neuralQuery.error.message}`
          : t("graph.loadFailed")}
      </div>
    );
  }

  if (!data || visibleNodes.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <Brain className="mb-3 h-10 w-10 text-slate-300" />
        <div className="text-sm font-medium text-slate-800">{t("neural.emptyTitle")}</div>
        <p className="mt-1 max-w-md text-xs text-slate-500">{t("neural.emptySubtitle")}</p>
      </div>
    );
  }

  const vbWidth = 1040 / zoom;
  const vbHeight = 680 / zoom;
  const vbX = -vbWidth / 2 - pan.x;
  const vbY = -vbHeight / 2 - pan.y;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#f7f1e6]">
      {/* Üst sinaptik katman kontrolleri */}
      <div className="absolute left-3 right-28 top-2.5 z-10 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-xs">
        <span className="font-medium text-slate-700">
          {t("neural.statsSummary", {
            concepts: data.stats.concept_count,
            papers: data.stats.paper_count,
            claims: data.stats.claim_count,
            bridges: data.stats.semantic_bridges,
          })}
        </span>
        <span className="h-3 w-px bg-slate-200" />
        <button
          type="button"
          onClick={() => setShowPapers((v) => !v)}
          className={`rounded-full border px-2 py-0.5 font-medium transition ${
            showPapers
              ? "border-sky-300 bg-sky-50 text-sky-800"
              : "border-slate-200 bg-white text-slate-500"
          }`}
        >
          {t("neural.layer.papers")}
        </button>
        <button
          type="button"
          onClick={() => setShowClaims((v) => !v)}
          className={`rounded-full border px-2 py-0.5 font-medium transition ${
            showClaims && showPapers
              ? "border-violet-300 bg-violet-50 text-violet-800"
              : "border-slate-200 bg-white text-slate-500"
          }`}
        >
          {t("neural.layer.claims")}
        </button>
        <button
          type="button"
          onClick={() => setShowSemantic((v) => !v)}
          className={`rounded-full border px-2 py-0.5 font-medium transition ${
            showSemantic
              ? "border-indigo-300 bg-indigo-50 text-indigo-800"
              : "border-slate-200 bg-white text-slate-500"
          }`}
        >
          {t("neural.layer.semantic")}
        </button>
        {selectedNodeId && (
          <button
            type="button"
            onClick={() => setSelectedNodeId(null)}
            className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t("neural.resetSelection")}</span>
          </button>
        )}
      </div>

      {/* Yakınlaştırma kontrolleri */}
      <div className="absolute right-4 top-3 z-10 flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-xs">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
          title={t("pdfReader.zoomIn")}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.2).toFixed(2))))}
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
          title={t("pdfReader.zoomOut")}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
          title={t("common.reset")}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      <svg
        aria-label={t("graph.mode.neural")}
        viewBox={`${vbX} ${vbY} ${vbWidth} ${vbHeight}`}
        className="h-full w-full cursor-grab active:cursor-grabbing select-none"
        onMouseDown={(e) => {
          if ((e.target as Element).tagName.toLowerCase() === "svg") {
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              startPanX: pan.x,
              startPanY: pan.y,
            };
          }
        }}
        onMouseMove={(e) => {
          if (!dragRef.current) return;
          const dx = (e.clientX - dragRef.current.x) / zoom;
          const dy = (e.clientY - dragRef.current.y) / zoom;
          setPan({
            x: dragRef.current.startPanX + dx,
            y: dragRef.current.startPanY + dy,
          });
        }}
        onMouseUp={() => {
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
        }}
      >
        {/* Organik parşömen rehber halkaları */}
        <circle cx={0} cy={0} r={160} fill="none" stroke="#e5dac7" strokeDasharray="3 6" strokeWidth={1} />
        <circle cx={0} cy={0} r={285} fill="none" stroke="#e5dac7" strokeDasharray="3 6" strokeWidth={1} />

        {/* Sinapslar (akson bağlantıları) */}
        <g>
          {visibleSynapses.map((syn) => {
            const p1 = positioned[syn.source];
            const p2 = positioned[syn.target];
            if (!p1 || !p2) return null;

            const isFiring = impulse ? impulse.activeSynapses.has(syn.id) : false;
            const dimmed = impulse !== null && !isFiring;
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
                strokeWidth={
                  isFiring
                    ? 2.6 + syn.weight
                    : syn.kind === "causal"
                      ? 1.8
                      : syn.kind === "semantic_bridge"
                        ? 1.5
                        : 1.0
                }
                strokeDasharray={
                  syn.kind === "semantic_bridge"
                    ? "6 4"
                    : syn.kind === "supports_claim"
                      ? "2 3"
                      : undefined
                }
                strokeOpacity={dimmed ? 0.14 : isFiring ? 0.95 : 0.65}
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
            const isHop1 = impulse?.hop1.has(node.id) ?? false;
            const isHop2 = impulse?.hop2.has(node.id) ?? false;
            const dimmed = impulse !== null && !isSelected && !isHop1 && !isHop2;

            return (
              <g
                key={node.id}
                transform={`translate(${pt.x}, ${pt.y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                }}
                style={{ cursor: "pointer", opacity: dimmed ? 0.24 : 1 }}
                role="button"
                aria-label={node.label}
              >
                {(isSelected || isHop1) && (
                  <circle
                    r={pt.radius + (isSelected ? 9 : 5)}
                    fill={pal.halo}
                    fillOpacity={isSelected ? 0.85 : 0.5}
                  />
                )}
                <circle
                  r={pt.radius}
                  fill={pal.fill}
                  stroke={isSelected ? "#2b241b" : pal.stroke}
                  strokeWidth={isSelected ? 2.6 : 1.5}
                />
                {(node.kind !== "claim" || isSelected || isHop1) && (
                  <text
                    y={pt.radius + 12}
                    textAnchor="middle"
                    fill="#2b241b"
                    fontSize={node.kind === "concept" ? 10.5 : 9.2}
                    fontWeight={node.kind === "concept" || isSelected ? 600 : 500}
                  >
                    {truncateLabel(node.label, node.kind === "concept" ? 24 : 20)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Alt durum veya seçili nöron bilgi kartı */}
      <div className="absolute bottom-3 left-4 z-10 flex max-w-md flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-xs">
        {impulse ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-indigo-800">
            <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
            {t("neural.firingSummary", { hop1: impulse.hop1.size, hop2: impulse.hop2.size })}
          </span>
        ) : (
          <span className="text-slate-600">{t("neural.clickHint")}</span>
        )}
      </div>

      {selectedNode && (
        <div className="absolute bottom-3 right-4 z-10 w-72 rounded-xl border border-slate-200 bg-white/95 p-3.5 text-xs shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
              {t(`neural.kind.${selectedNode.kind}`)}
            </span>
            {selectedNode.year && (
              <span className="font-mono text-[10px] text-slate-500">{selectedNode.year}</span>
            )}
          </div>
          <div className="mt-1.5 font-semibold leading-snug text-slate-900">{selectedNode.label}</div>
          {selectedNode.subtitle && (
            <div className="mt-0.5 text-[11px] text-slate-500">{selectedNode.subtitle}</div>
          )}
          {selectedNode.quote_snippet && (
            <p className="mt-1.5 line-clamp-3 border-l-2 border-indigo-200 pl-2 text-[11px] italic text-slate-600">
              “{selectedNode.quote_snippet}”
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {selectedNode.variable_id && (
              <button
                type="button"
                onClick={() => onFocusCausalNode(selectedNode.variable_id!)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
              >
                <GitFork className="h-3 w-3" />
                <span>{t("neural.focusCausalNode")}</span>
              </button>
            )}
            {selectedNode.paper_id && (
              <button
                type="button"
                onClick={() => focusPaperDetail(selectedNode.paper_id!)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <BookOpen className="h-3 w-3" />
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
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100"
              >
                <FileText className="h-3 w-3" />
                <span>{t("neural.openSourcePdf", { page: selectedNode.page_number })}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
