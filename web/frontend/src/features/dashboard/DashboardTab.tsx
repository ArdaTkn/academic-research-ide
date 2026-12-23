import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  FileText,
  GitFork,
  GitMerge,
  Loader2,
  ShieldCheck,
  Sparkles,
  Table2,
  Wand2,
} from "lucide-react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function DashboardTab() {
  const { t, locale, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveProjectId = useWorkspaceStore((s) => s.setActiveProjectId);
  const setSelectedDraftId = useWorkspaceStore((s) => s.setSelectedDraftId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const setGraphViewMode = useWorkspaceStore((s) => s.setGraphViewMode);
  const focusVariableInGraph = useWorkspaceStore((s) => s.focusVariableInGraph);
  const setSelectedGapPair = useWorkspaceStore((s) => s.setSelectedGapPair);
  const setGraphInspectorTab = useWorkspaceStore((s) => s.setGraphInspectorTab);
  const setPrismaModalOpen = useWorkspaceStore((s) => s.setPrismaModalOpen);
  const setOnboardingOpen = useWorkspaceStore((s) => s.setOnboardingOpen);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const overviewQuery = useQuery({
    queryKey: ["overview-analytics", locale, activeProjectId],
    queryFn: () => apiClient.getOverviewAnalytics(activeProjectId),
  });

  const seedDemoMutation = useMutation({
    mutationFn: () => apiClient.seedDemoWorkspace(),
    onSuccess: (res) => {
      if (res.project_id) setActiveProjectId(res.project_id);
      if (res.draft_id) setSelectedDraftId(res.draft_id);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["overview-analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["papers"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["graph"] }),
        queryClient.invalidateQueries({ queryKey: ["neural-map"] }),
        queryClient.invalidateQueries({ queryKey: ["matrix"] }),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
      ]);
      pushToast(
        "success",
        t(res.already_existed ? "onboarding.demoAlreadyExists" : "onboarding.demoLoaded", {
          name: res.project_name,
        }),
      );
    },
    onError: (err) => {
      pushToast("error", err instanceof Error ? err.message : t("overview.loadFailed"));
    },
  });

  const data = overviewQuery.data;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-slate-50">
      <div className="border-b border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-academic text-base font-semibold tracking-tight text-slate-900">
              {t("overview.title")}
            </h1>
            <p className="mt-0.5 text-[11px] text-slate-500">{t("overview.subtitle")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeProjectId && (
              <button
                type="button"
                onClick={() => setPrismaModalOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <GitMerge className="h-3.5 w-3.5 text-indigo-600" />
                <span>{t("overview.openPrismaBtn")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setGraphViewMode("neural");
                setActiveTab("graph");
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              <Brain className="h-3.5 w-3.5" />
              <span>{t("overview.openNeuralBtn")}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
        {overviewQuery.isLoading ? (
          <div className="flex items-center justify-center py-16 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-600" />
            <span>{t("overview.loading")}</span>
          </div>
        ) : overviewQuery.isError ? (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {overviewQuery.error instanceof ApiClientError
                ? `${overviewQuery.error.error_code}: ${overviewQuery.error.message}`
                : t("overview.loadFailed")}
            </span>
          </div>
        ) : data && data.total_papers === 0 ? (
          <div className="rounded-2xl border border-[#dfd5c3] bg-[#faf6ee] p-6 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#dfc088] bg-[#f7ebd4] px-2.5 py-0.5 text-[11px] font-semibold text-[#7b460c]">
                  <Sparkles className="h-3 w-3" />
                  <span>{t("app.title")}</span>
                </span>
                <h2 className="mt-2.5 font-academic text-xl font-semibold text-[#2b241b]">
                  {t("overview.welcomeTitle")}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#5f5242]">
                  {t("overview.welcomeSubtitle")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={seedDemoMutation.isPending}
                  onClick={() => seedDemoMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#935711] px-4 py-2 text-xs font-medium text-[#fffdf8] shadow-xs transition hover:bg-[#7b460c] disabled:opacity-60"
                >
                  {seedDemoMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{t("overview.loadDemoBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnboardingOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#cfc2ac] bg-[#fcf9f3] px-3.5 py-2 text-xs font-medium text-[#4c4134] transition hover:bg-[#ece3d2]"
                >
                  <Wand2 className="h-3.5 w-3.5 text-[#935711]" />
                  <span>{t("overview.openSetupBtn")}</span>
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-3">
              <div className="rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
                  <BookOpen className="h-4 w-4 text-[#935711]" />
                  <span>{t("overview.step1Title")}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#5f5242]">
                  {t("overview.step1Desc")}
                </p>
              </div>
              <div className="rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
                  <Wand2 className="h-4 w-4 text-[#2f6773]" />
                  <span>{t("overview.step2Title")}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#5f5242]">
                  {t("overview.step2Desc")}
                </p>
              </div>
              <div className="rounded-xl border border-[#dfd5c3] bg-[#fcf9f3] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#2b241b]">
                  <Brain className="h-4 w-4 text-[#2f6842]" />
                  <span>{t("overview.step3Title")}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#5f5242]">
                  {t("overview.step3Desc")}
                </p>
              </div>
            </div>
          </div>
        ) : data ? (
          <>
            {/* KPI Kartları */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t("overview.kpi.papers")}</span>
                  <BookOpen className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 font-academic text-2xl font-bold text-slate-900 tabular-nums">
                  {formatNumber(data.total_papers)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {t("overview.kpi.completedSub", { count: data.completed_papers })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t("overview.kpi.variables")}</span>
                  <GitFork className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 font-academic text-2xl font-bold text-slate-900 tabular-nums">
                  {formatNumber(data.total_variables)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {t("overview.kpi.relsSub", { count: data.total_relationships })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t("overview.kpi.scales")}</span>
                  <Table2 className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 font-academic text-2xl font-bold text-slate-900 tabular-nums">
                  {formatNumber(data.total_scales)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {t("overview.kpi.claimsSub", { count: data.total_claims })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t("overview.kpi.drafts")}</span>
                  <FileText className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 font-academic text-2xl font-bold text-slate-900 tabular-nums">
                  {formatNumber(data.total_drafts)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {t("overview.kpi.contradictionsSub", {
                    contradictions: data.contradiction_count,
                    gaps: data.gap_count,
                  })}
                </div>
              </div>
            </div>

            {/* Kanıt Doğrulama (Grounding) Barı */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>{t("overview.groundingTitle")}</span>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] tabular-nums">
                  <span className="font-medium text-emerald-800">
                    {t("overview.grounding.verified", { pct: data.grounding_verified_pct })}
                  </span>
                  <span className="font-medium text-amber-800">
                    {t("overview.grounding.partial", { pct: data.grounding_partial_pct })}
                  </span>
                  <span className="font-medium text-slate-600">
                    {t("overview.grounding.unverified", { pct: data.grounding_unverified_pct })}
                  </span>
                </div>
              </div>
              <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="bg-emerald-600 transition-all"
                  style={{ width: `${data.grounding_verified_pct}%` }}
                />
                <div
                  className="bg-amber-500 transition-all"
                  style={{ width: `${data.grounding_partial_pct}%` }}
                />
                <div
                  className="bg-slate-300 transition-all"
                  style={{ width: `${data.grounding_unverified_pct}%` }}
                />
              </div>
            </div>

            {/* Yıllara Göre Yayınlar + Başlıca Yöntemler */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t("overview.yearsTitle")}
                </h2>
                {data.papers_by_year.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">{t("overview.yearsEmpty")}</p>
                ) : (
                  <svg viewBox="0 0 420 150" className="mt-3 h-36 w-full">
                    {(() => {
                      const items = data.papers_by_year.slice(-10);
                      const maxCnt = Math.max(1, ...items.map((i) => i.count));
                      const slotW = 380 / items.length;
                      const barW = Math.min(34, slotW * 0.65);
                      return items.map((item, idx) => {
                        const h = Math.max(6, (item.count / maxCnt) * 95);
                        const x = 20 + idx * slotW + (slotW - barW) / 2;
                        const y = 118 - h;
                        return (
                          <g key={item.year}>
                            <rect x={x} y={y} width={barW} height={h} rx={4} fill="#935711" />
                            <text
                              x={x + barW / 2}
                              y={y - 5}
                              textAnchor="middle"
                              fontSize="10"
                              fontWeight="600"
                              fill="#2b241b"
                            >
                              {item.count}
                            </text>
                            <text
                              x={x + barW / 2}
                              y={136}
                              textAnchor="middle"
                              fontSize="10"
                              fill="#746653"
                            >
                              {item.year}
                            </text>
                          </g>
                        );
                      });
                    })()}
                  </svg>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t("overview.methodsTitle")}
                </h2>
                {data.top_methods.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">{t("overview.methodsEmpty")}</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {data.top_methods.map((m) => {
                      const maxM = Math.max(1, data.top_methods[0]?.count ?? 1);
                      const pct = Math.round((m.count / maxM) * 100);
                      return (
                        <div key={m.method} className="text-xs">
                          <div className="flex justify-between text-slate-700">
                            <span className="truncate font-medium">{m.method}</span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatNumber(m.count)}
                            </span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-sky-600" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* En Çok Çalışılan Kavramlar + Öncelikli Boşluklar */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t("overview.constructsTitle")}
                </h2>
                {data.top_variables.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">{t("overview.constructsEmpty")}</p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {data.top_variables.map((v) => (
                      <button
                        key={v.variable_id}
                        type="button"
                        onClick={() => {
                          setGraphViewMode("causal");
                          focusVariableInGraph(v.variable_id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:border-indigo-300 hover:bg-indigo-50"
                      >
                        <span>{v.display_label}</span>
                        <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                          {v.paper_count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                  <span>{t("overview.gapsTitle")}</span>
                </h2>
                {data.top_gaps.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">{t("overview.gapsEmpty")}</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {data.top_gaps.map((gap) => (
                      <button
                        key={`${gap.source_variable_id}::${gap.target_variable_id}`}
                        type="button"
                        onClick={() => {
                          setGraphViewMode("causal");
                          setSelectedGapPair([gap.source_variable_id, gap.target_variable_id]);
                          setGraphInspectorTab("gaps");
                          setActiveTab("graph");
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-left text-xs hover:border-sky-300 hover:bg-sky-50/60"
                      >
                        <span className="truncate font-medium text-slate-900">
                          {gap.source_label} ↔ {gap.target_label}
                        </span>
                        <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800 tabular-nums">
                          {gap.gap_score.toFixed(2)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
