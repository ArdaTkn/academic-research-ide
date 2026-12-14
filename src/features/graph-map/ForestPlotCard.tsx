import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, FileText, Loader2 } from "lucide-react";
import { apiClient } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

interface ForestPlotCardProps {
  edgeKey: string;
  projectId: string | null;
}

export function ForestPlotCard({ edgeKey, projectId }: ForestPlotCardProps) {
  const { t } = useI18n();
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);

  const metaQuery = useQuery({
    queryKey: ["edge-meta-analysis", edgeKey, projectId],
    queryFn: () => apiClient.getEdgeMetaAnalysis(edgeKey, projectId),
    enabled: Boolean(edgeKey),
  });

  const data = metaQuery.data;

  return (
    <div className="mt-4 rounded-2xl border border-[#dfd5c3] bg-[#faf6ee] p-3.5 text-xs shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-[#2b241b]">
          <BarChart3 className="h-3.5 w-3.5 shrink-0 text-[#935711]" />
          <span className="truncate">{t("forest.title")}</span>
        </div>
        {data && data.heterogeneity_i2 !== null && (
          <span className="shrink-0 rounded-full border border-[#dfc088] bg-[#f7ebd4] px-2 py-0.5 text-[10px] font-semibold text-[#7b460c] tabular-nums">
            {t("forest.i2Badge", { i2: data.heterogeneity_i2 })}
          </span>
        )}
      </div>

      {metaQuery.isLoading ? (
        <div className="flex items-center gap-2 py-4 text-[11px] text-[#746653]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#935711]" />
          <span>{t("forest.loading")}</span>
        </div>
      ) : !data || data.studies.length === 0 ? (
        <p className="mt-2 text-[11px] text-[#746653]">{t("forest.empty")}</p>
      ) : (
        <div className="mt-2.5 space-y-2.5">
          <div className="text-[11px] text-[#5f5242]">
            {t("forest.studiesN", { count: data.study_count, n: data.total_sample_size })}
            {data.metrics_seen.length > 0 && ` · ${data.metrics_seen.join(", ")}`}
          </div>

          {data.mixed_metrics_warning && (
            <div className="flex items-start gap-1.5 rounded-xl border border-[#e7c87e] bg-[#faf0d7] px-2.5 py-2 text-[10px] text-[#613d0b]">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-[#b07817]" />
              <span>{t("forest.mixedWarning", { metrics: data.metrics_seen.join(", ") })}</span>
            </div>
          )}

          {(() => {
            const allValues = [
              0,
              ...data.studies.flatMap((s) => [s.ci_low, s.ci_high]),
              ...(data.ci_low !== null && data.ci_high !== null ? [data.ci_low, data.ci_high] : []),
            ];
            const minVal = Math.min(...allValues, -0.5);
            const maxVal = Math.max(...allValues, 0.5);
            const span = Math.max(0.2, maxVal - minVal);
            const plotLeft = 10;
            const plotWidth = 200;
            const toX = (v: number) => plotLeft + ((v - minVal) / span) * plotWidth;
            const zeroX = toX(0);

            return (
              <div className="space-y-2">
                {data.studies.map((st) => {
                  const cx = toX(st.effect_size);
                  const lx = toX(st.ci_low);
                  const hx = toX(st.ci_high);
                  const boxSize = Math.max(4.5, Math.min(10, 4 + (st.weight_pct / 100) * 8));
                  const authorLabel = st.authors[0]?.split(" ").pop() ?? st.paper_title.slice(0, 14);
                  return (
                    <div
                      key={st.relationship_id}
                      className="rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            openPdfAtPage(st.paper_id, st.page_number, undefined, st.paper_title)
                          }
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-[#935711]"
                          title={st.paper_title}
                        >
                          <FileText className="h-3 w-3 shrink-0 text-[#968772]" />
                          <span className="truncate font-medium text-[#2b241b]">
                            {authorLabel} {st.year ? `(${st.year})` : ""}
                          </span>
                        </button>

                        <span className="shrink-0 font-mono text-[10px] font-medium text-[#4c4134] tabular-nums">
                          {st.effect_size.toFixed(2)} ({st.weight_pct}%)
                        </span>
                      </div>

                      <svg viewBox="0 0 220 18" className="mt-1 h-4 w-full overflow-visible">
                        <line x1={plotLeft} y1={9} x2={plotLeft + plotWidth} y2={9} stroke="#ece3d2" strokeWidth={1} />
                        <line x1={zeroX} y1={1} x2={zeroX} y2={17} stroke="#cfc2ac" strokeDasharray="2 2" />
                        <line x1={lx} y1={9} x2={hx} y2={9} stroke="#5f5242" strokeWidth={1.4} strokeLinecap="round" />
                        <rect
                          x={cx - boxSize / 2}
                          y={9 - boxSize / 2}
                          width={boxSize}
                          height={boxSize}
                          rx={1.5}
                          fill={st.direction === "negative" ? "#a13428" : "#2f6842"}
                        />
                      </svg>
                    </div>
                  );
                })}

                {data.pooled_effect !== null && data.ci_low !== null && data.ci_high !== null && (
                  <div className="rounded-xl border border-[#dfc088] bg-[#f7ebd4]/70 px-3 py-2.5 text-[11px] font-semibold text-[#4f2c08]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{t("forest.pooled")}</span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums">
                        {data.pooled_effect.toFixed(2)} [{data.ci_low.toFixed(2)}, {data.ci_high.toFixed(2)}]
                      </span>
                    </div>
                    <svg viewBox="0 0 220 20" className="mt-1.5 h-5 w-full overflow-visible">
                      <line x1={plotLeft} y1={10} x2={plotLeft + plotWidth} y2={10} stroke="#efdcb7" strokeWidth={1} />
                      <line x1={zeroX} y1={1} x2={zeroX} y2={19} stroke="#b88132" strokeDasharray="2 2" />
                      <polygon
                        points={`${toX(data.ci_low)},10 ${toX(data.pooled_effect)},4 ${toX(data.ci_high)},10 ${toX(data.pooled_effect)},16`}
                        fill="#935711"
                      />
                    </svg>
                  </div>
                )}
              </div>
            );
          })()}

          {data.studies.some((s) => s.estimated_se) && (
            <p className="text-[10px] text-[#746653]">{t("forest.estimatedSeNote")}</p>
          )}
        </div>
      )}
    </div>
  );
}
