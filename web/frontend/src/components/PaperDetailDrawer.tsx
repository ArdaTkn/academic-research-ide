import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, ExternalLink, Globe, Loader2, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { GroundingBadge } from "@/components/GroundingBadge";
import { useI18n, type TranslationKey } from "@/i18n";
import { safeHttpUrl } from "@/lib/safeUrl";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  MetadataEnrichResponse,
  Relationship,
  RelationshipDirection,
  Scale,
  VariableRole,
} from "@/types/contracts";

const ROLE_KEY: Record<VariableRole, TranslationKey> = {
  independent: "paperDrawer.role.independent",
  dependent: "paperDrawer.role.dependent",
  mediator: "paperDrawer.role.mediator",
  moderator: "paperDrawer.role.moderator",
  control: "paperDrawer.role.control",
  outcome: "paperDrawer.role.outcome",
};

const DIRECTIONS: RelationshipDirection[] = [
  "positive",
  "negative",
  "insignificant",
  "mixed",
  "curvilinear",
];

function parseOptionalInt(val: string): number | null {
  const t = val.trim();
  if (!t) return null;
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalFloat(val: string): number | null {
  const t = val.trim();
  if (!t) return null;
  const n = Number.parseFloat(t);
  return Number.isFinite(n) ? n : null;
}

export function PaperDetailDrawer() {
  const { t, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const selectedPaperId = useWorkspaceStore((s) => s.selectedPaperId);
  const selectedScaleId = useWorkspaceStore((s) => s.selectedScaleId);
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);

  const [isEditingPaper, setIsEditingPaper] = useState(false);
  const [paperTitle, setPaperTitle] = useState("");
  const [paperAuthors, setPaperAuthors] = useState("");
  const [paperYear, setPaperYear] = useState("");
  const [paperJournal, setPaperJournal] = useState("");
  const [paperDoi, setPaperDoi] = useState("");
  const [paperSampleSize, setPaperSampleSize] = useState("");
  const [paperDesign, setPaperDesign] = useState("");
  const [paperPopulation, setPaperPopulation] = useState("");
  const [paperMethods, setPaperMethods] = useState("");

  const [editingScaleId, setEditingScaleId] = useState<string | null>(null);
  const [scaleName, setScaleName] = useState("");
  const [scaleItems, setScaleItems] = useState("");
  const [scaleAlpha, setScaleAlpha] = useState("");
  const [scaleCr, setScaleCr] = useState("");
  const [scaleAve, setScaleAve] = useState("");
  const [scaleFormat, setScaleFormat] = useState("");

  const [editingRelId, setEditingRelId] = useState<string | null>(null);
  const [relDirection, setRelDirection] = useState<RelationshipDirection>("positive");
  const [relEffectSize, setRelEffectSize] = useState("");
  const [relEffectMetric, setRelEffectMetric] = useState("");
  const [relPValue, setRelPValue] = useState("");
  const [relMethod, setRelMethod] = useState("");

  const [enrichBanner, setEnrichBanner] = useState<MetadataEnrichResponse | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ["paper-detail", selectedPaperId],
    queryFn: () => apiClient.getPaperDetail(selectedPaperId!),
    enabled: Boolean(selectedPaperId),
  });

  useEffect(() => {
    setIsEditingPaper(false);
    setEditingScaleId(null);
    setEditingRelId(null);
    setEnrichBanner(null);
    setEditNotice(null);
  }, [selectedPaperId]);

  const data = detailQuery.data;

  const invalidateAfterEdit = () => {
    void queryClient.invalidateQueries({ queryKey: ["paper-detail", selectedPaperId] });
    void queryClient.invalidateQueries({ queryKey: ["papers"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix-methods"] });
    void queryClient.invalidateQueries({ queryKey: ["graph"] });
    void queryClient.invalidateQueries({ queryKey: ["citation-suggestions"] });
  };

  const paperSaveMutation = useMutation({
    mutationFn: () =>
      apiClient.updatePaper(selectedPaperId!, {
        title: paperTitle.trim() || undefined,
        authors: paperAuthors
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
        year: parseOptionalInt(paperYear),
        journal: paperJournal.trim() || null,
        doi: paperDoi.trim() || null,
        sample_size: parseOptionalInt(paperSampleSize),
        research_design: paperDesign.trim() || null,
        sample_population: paperPopulation.trim() || null,
        statistical_methods: paperMethods
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      setIsEditingPaper(false);
      setEditNotice(t("edit.savedSuccess"));
      invalidateAfterEdit();
    },
  });

  const enrichMutation = useMutation({
    mutationFn: () => apiClient.enrichPaperMetadata(selectedPaperId!),
    onSuccess: (res) => {
      setEnrichBanner(res);
      if (res.updated_fields.length > 0) {
        invalidateAfterEdit();
      }
    },
  });

  const scaleSaveMutation = useMutation({
    mutationFn: (scaleId: string) =>
      apiClient.updateScale(scaleId, {
        name: scaleName.trim() || undefined,
        item_count: parseOptionalInt(scaleItems),
        cronbach_alpha: parseOptionalFloat(scaleAlpha),
        composite_reliability: parseOptionalFloat(scaleCr),
        ave: parseOptionalFloat(scaleAve),
        response_format: scaleFormat.trim() || null,
        mark_verified: true,
      }),
    onSuccess: () => {
      setEditingScaleId(null);
      setEditNotice(t("edit.savedSuccess"));
      invalidateAfterEdit();
    },
  });

  const relSaveMutation = useMutation({
    mutationFn: (relId: string) =>
      apiClient.updateRelationship(relId, {
        direction: relDirection,
        effect_size: parseOptionalFloat(relEffectSize),
        effect_metric: relEffectMetric.trim() || null,
        p_value: relPValue.trim() || null,
        statistical_method: relMethod.trim() || null,
        mark_verified: true,
      }),
    onSuccess: () => {
      setEditingRelId(null);
      setEditNotice(t("edit.savedSuccess"));
      invalidateAfterEdit();
    },
  });

  if (!selectedPaperId) return null;

  const startEditPaper = () => {
    if (!data) return;
    setPaperTitle(data.paper.title);
    setPaperAuthors(data.paper.authors.join(", "));
    setPaperYear(data.paper.year !== null ? String(data.paper.year) : "");
    setPaperJournal(data.paper.journal ?? "");
    setPaperDoi(data.paper.doi ?? "");
    setPaperSampleSize(data.paper.sample_size !== null ? String(data.paper.sample_size) : "");
    setPaperDesign(data.paper.research_design ?? "");
    setPaperPopulation(data.paper.sample_population ?? "");
    setPaperMethods(data.paper.statistical_methods.join(", "));
    setIsEditingPaper(true);
  };

  const startEditScale = (scale: Scale) => {
    setEditingScaleId(scale.id);
    setScaleName(scale.name);
    setScaleItems(scale.item_count !== null ? String(scale.item_count) : "");
    setScaleAlpha(scale.cronbach_alpha !== null ? String(scale.cronbach_alpha) : "");
    setScaleCr(scale.composite_reliability !== null ? String(scale.composite_reliability) : "");
    setScaleAve(scale.ave !== null ? String(scale.ave) : "");
    setScaleFormat(scale.response_format ?? "");
  };

  const startEditRel = (rel: Relationship) => {
    setEditingRelId(rel.id);
    setRelDirection(rel.direction);
    setRelEffectSize(rel.effect_size !== null ? String(rel.effect_size) : "");
    setRelEffectMetric(rel.effect_metric ?? "");
    setRelPValue(rel.p_value ?? "");
    setRelMethod(rel.statistical_method ?? "");
  };

  const varNameById = new Map<string, string>();
  if (data) {
    for (const pv of data.variables) {
      if (!varNameById.has(pv.variable_id)) {
        varNameById.set(pv.variable_id, pv.local_name);
      }
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">{t("paperDrawer.title")}</h2>
        </div>
        <div className="flex items-center gap-1.5">
          {data && (
            <>
              <button
                type="button"
                onClick={() => enrichMutation.mutate()}
                disabled={enrichMutation.isPending}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
              >
                {enrichMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Globe className="h-3 w-3" />
                )}
                <span>{enrichMutation.isPending ? t("edit.enriching") : t("edit.enrichButton")}</span>
              </button>
              <button
                type="button"
                onClick={() => (isEditingPaper ? setIsEditingPaper(false) : startEditPaper())}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Pencil className="h-3 w-3" />
                <span>{isEditingPaper ? t("edit.cancel") : t("edit.paperButton")}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => focusPaperDetail(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t("paperDrawer.closeAria")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {detailQuery.isLoading ? (
          <div className="flex items-center gap-2 py-12 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("paperDrawer.loading")}
          </div>
        ) : detailQuery.isError ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            {detailQuery.error instanceof ApiClientError
              ? `${detailQuery.error.error_code}: ${detailQuery.error.message}`
              : t("paperDrawer.loadFailed")}
          </div>
        ) : data ? (
          <div className="space-y-5">
            {enrichBanner && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  enrichBanner.source === "none"
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
                }`}
              >
                <span>{enrichBanner.message}</span>
                <div className="flex items-center gap-2">
                  {enrichBanner.citation_count !== null && (
                    <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                      {t("edit.citationsCount", { count: enrichBanner.citation_count })}
                    </span>
                  )}
                  {enrichBanner.open_access_url && (
                    <a
                      href={safeHttpUrl(enrichBanner.open_access_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold underline"
                    >
                      <span>{t("edit.openAccessPdf")}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            )}

            {editNotice && (
              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
                <span className="inline-flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  {editNotice}
                </span>
                <button type="button" onClick={() => setEditNotice(null)} className="text-emerald-600">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {isEditingPaper ? (
              <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-slate-50 p-3.5 text-xs">
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">{t("edit.titleLabel")}</span>
                  <input
                    type="text"
                    aria-label={t("edit.titleLabel")}
                    value={paperTitle}
                    onChange={(e) => setPaperTitle(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">{t("edit.authorsLabel")}</span>
                  <input
                    type="text"
                    aria-label={t("edit.authorsLabel")}
                    value={paperAuthors}
                    onChange={(e) => setPaperAuthors(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-600">{t("edit.yearLabel")}</span>
                    <input
                      type="number"
                      aria-label={t("edit.yearLabel")}
                      value={paperYear}
                      onChange={(e) => setPaperYear(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-600">{t("edit.doiLabel")}</span>
                    <input
                      type="text"
                      aria-label={t("edit.doiLabel")}
                      value={paperDoi}
                      onChange={(e) => setPaperDoi(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">{t("edit.journalLabel")}</span>
                  <input
                    type="text"
                    aria-label={t("edit.journalLabel")}
                    value={paperJournal}
                    onChange={(e) => setPaperJournal(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-600">{t("edit.sampleSizeLabel")}</span>
                    <input
                      type="number"
                      aria-label={t("edit.sampleSizeLabel")}
                      value={paperSampleSize}
                      onChange={(e) => setPaperSampleSize(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-600">{t("edit.designLabel")}</span>
                    <input
                      type="text"
                      aria-label={t("edit.designLabel")}
                      value={paperDesign}
                      onChange={(e) => setPaperDesign(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">{t("edit.populationLabel")}</span>
                  <input
                    type="text"
                    aria-label={t("edit.populationLabel")}
                    value={paperPopulation}
                    onChange={(e) => setPaperPopulation(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600">{t("edit.methodsLabel")}</span>
                  <input
                    type="text"
                    aria-label={t("edit.methodsLabel")}
                    value={paperMethods}
                    onChange={(e) => setPaperMethods(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsEditingPaper(false)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                  >
                    {t("edit.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={paperSaveMutation.isPending}
                    onClick={() => paperSaveMutation.mutate()}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {t("edit.save")}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <h3 className="text-base font-semibold leading-snug text-slate-900">{data.paper.title}</h3>
                <p className="mt-1 text-xs text-slate-600">
                  {data.paper.authors.length > 0 ? data.paper.authors.join(", ") : t("paperDrawer.noAuthors")}
                  {data.paper.year ? ` (${data.paper.year})` : ""}
                  {data.paper.journal ? ` · ${data.paper.journal}` : ""}
                </p>
                {data.paper.doi && (
                  <p className="mt-0.5 font-mono text-[11px] text-indigo-700">DOI: {data.paper.doi}</p>
                )}
                <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                  <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700 tabular-nums">
                    {t("paperDrawer.sampleN")}:{" "}
                    {data.paper.sample_size !== null ? formatNumber(data.paper.sample_size) : t("common.dash")}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700">
                    {t("paperDrawer.design")}: {data.paper.research_design ?? t("common.dash")}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700">
                    {t("paperDrawer.methods")}: {data.paper.statistical_methods.join(", ") || t("common.dash")}
                  </span>
                </div>
                {data.paper.sample_population && (
                  <p className="mt-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-700">{t("paperDrawer.sampleProfile")}</span>{" "}
                    {data.paper.sample_population}
                  </p>
                )}
              </div>
            )}

            <section>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t("paperDrawer.scalesTitle", { count: data.scales.length })}
              </h4>
              {data.scales.length === 0 ? (
                <p className="text-xs text-slate-500">{t("paperDrawer.noScales")}</p>
              ) : (
                <div className="space-y-2">
                  {data.scales.map((scale) => {
                    const highlighted = selectedScaleId === scale.id;
                    const isEditingThis = editingScaleId === scale.id;
                    return (
                      <div
                        key={scale.id}
                        className={`rounded-lg border p-3 text-xs ${
                          highlighted ? "border-indigo-400 bg-indigo-50/50" : "border-slate-200 bg-slate-50/50"
                        }`}
                      >
                        {isEditingThis ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              aria-label={t("edit.scaleName")}
                              value={scaleName}
                              onChange={(e) => setScaleName(e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                            />
                            <div className="grid grid-cols-4 gap-1.5">
                              <input
                                type="number"
                                aria-label={t("edit.itemsCount")}
                                placeholder={t("edit.itemsCount")}
                                value={scaleItems}
                                onChange={(e) => setScaleItems(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="1"
                                aria-label={t("edit.alpha")}
                                placeholder="α"
                                value={scaleAlpha}
                                onChange={(e) => setScaleAlpha(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="1"
                                aria-label={t("edit.cr")}
                                placeholder="CR"
                                value={scaleCr}
                                onChange={(e) => setScaleCr(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="1"
                                aria-label={t("edit.ave")}
                                placeholder="AVE"
                                value={scaleAve}
                                onChange={(e) => setScaleAve(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                            </div>
                            <input
                              type="text"
                              aria-label={t("edit.responseFormat")}
                              placeholder={t("edit.responseFormat")}
                              value={scaleFormat}
                              onChange={(e) => setScaleFormat(e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingScaleId(null)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600"
                              >
                                {t("edit.cancel")}
                              </button>
                              <button
                                type="button"
                                disabled={scaleSaveMutation.isPending}
                                onClick={() => scaleSaveMutation.mutate(scale.id)}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
                              >
                                {t("edit.saveVerify")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-semibold text-slate-900">{scale.name}</div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <GroundingBadge
                                  compact
                                  status={scale.grounding_status}
                                  score={scale.grounding_score}
                                  note={scale.grounding_note}
                                />
                                <button
                                  type="button"
                                  onClick={() => startEditScale(scale)}
                                  title={t("edit.paperButton")}
                                  className="rounded border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    openPdfAtPage(
                                      data.paper.id,
                                      scale.page_number,
                                      scale.quote_snippet ?? scale.name,
                                      data.paper.title,
                                    );
                                    focusPaperDetail(null);
                                  }}
                                  title={t("pdfReader.openAtPage", { page: scale.page_number })}
                                  className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 tabular-nums hover:border-indigo-300 hover:bg-indigo-50"
                                >
                                  {t("common.pageShort", { page: scale.page_number })}
                                </button>
                              </div>
                            </div>
                            <div className="mt-1 text-[11px] text-slate-600">
                              {t("paperDrawer.scaleSource")} {scale.original_authors ?? t("common.dash")}
                              {scale.original_year ? ` (${scale.original_year})` : ""} · {t("paperDrawer.scaleFormat")}{" "}
                              {scale.response_format ?? t("common.dash")}
                            </div>
                            <div className="mt-2 grid grid-cols-4 gap-2 text-[11px] tabular-nums">
                              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                                <span className="text-slate-500">{t("paperDrawer.itemsShort")}</span>{" "}
                                <span className="font-semibold">{scale.item_count ?? t("common.dash")}</span>
                              </div>
                              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                                <span className="text-slate-500">α:</span>{" "}
                                <span className="font-semibold">
                                  {scale.cronbach_alpha !== null ? scale.cronbach_alpha.toFixed(2) : t("common.dash")}
                                </span>
                              </div>
                              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                                <span className="text-slate-500">CR:</span>{" "}
                                <span className="font-semibold">
                                  {scale.composite_reliability !== null
                                    ? scale.composite_reliability.toFixed(2)
                                    : t("common.dash")}
                                </span>
                              </div>
                              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                                <span className="text-slate-500">AVE:</span>{" "}
                                <span className="font-semibold">
                                  {scale.ave !== null ? scale.ave.toFixed(2) : t("common.dash")}
                                </span>
                              </div>
                            </div>
                            {scale.adaptation_notes && (
                              <p className="mt-2 text-[11px] text-slate-600">{scale.adaptation_notes}</p>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* İlişkiler (Satır içi doğrulama ve düzenleme) */}
            <section>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t("edit.relationshipsTitle", { count: data.relationships.length })}
              </h4>
              {data.relationships.length === 0 ? (
                <p className="text-xs text-slate-500">{t("edit.noRelationships")}</p>
              ) : (
                <div className="space-y-2">
                  {data.relationships.map((rel) => {
                    const srcLabel = varNameById.get(rel.source_variable_id) ?? rel.source_variable_id;
                    const tgtLabel = varNameById.get(rel.target_variable_id) ?? rel.target_variable_id;
                    const isEditingThis = editingRelId === rel.id;
                    return (
                      <div key={rel.id} className="rounded-lg border border-slate-200 bg-slate-50/40 p-2.5 text-xs">
                        {isEditingThis ? (
                          <div className="space-y-2">
                            <div className="font-semibold text-slate-900">
                              {srcLabel} → {tgtLabel}
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <select
                                aria-label={t("edit.direction")}
                                value={relDirection}
                                onChange={(e) => setRelDirection(e.target.value as RelationshipDirection)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              >
                                {DIRECTIONS.map((d) => (
                                  <option key={d} value={d}>
                                    {t(`graph.dir.${d}`)}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="number"
                                step="0.01"
                                aria-label={t("edit.effectSize")}
                                placeholder={t("edit.effectSize")}
                                value={relEffectSize}
                                onChange={(e) => setRelEffectSize(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                aria-label={t("edit.effectMetric")}
                                placeholder={t("edit.effectMetric")}
                                value={relEffectMetric}
                                onChange={(e) => setRelEffectMetric(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                aria-label={t("edit.pValue")}
                                placeholder={t("edit.pValue")}
                                value={relPValue}
                                onChange={(e) => setRelPValue(e.target.value)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                              />
                            </div>
                            <input
                              type="text"
                              aria-label={t("edit.statMethod")}
                              placeholder={t("edit.statMethod")}
                              value={relMethod}
                              onChange={(e) => setRelMethod(e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingRelId(null)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600"
                              >
                                {t("edit.cancel")}
                              </button>
                              <button
                                type="button"
                                disabled={relSaveMutation.isPending}
                                onClick={() => relSaveMutation.mutate(rel.id)}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
                              >
                                {t("edit.saveVerify")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900">
                                {srcLabel} → {tgtLabel}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-medium">
                                  {t(`graph.dir.${rel.direction}`)}
                                </span>
                                {rel.effect_size !== null && (
                                  <span className="tabular-nums">
                                    {rel.effect_metric ?? "eff"}={rel.effect_size.toFixed(2)}
                                  </span>
                                )}
                                {rel.p_value && <span className="tabular-nums">{rel.p_value}</span>}
                                {rel.statistical_method && <span>· {rel.statistical_method}</span>}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <GroundingBadge
                                compact
                                status={rel.grounding_status}
                                score={rel.grounding_score}
                                note={rel.grounding_note}
                              />
                              <button
                                type="button"
                                onClick={() => startEditRel(rel)}
                                title={t("edit.paperButton")}
                                className="rounded border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  openPdfAtPage(
                                    data.paper.id,
                                    rel.page_number,
                                    rel.quote_snippet ?? `${srcLabel} ${tgtLabel}`,
                                    data.paper.title,
                                  );
                                  focusPaperDetail(null);
                                }}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 tabular-nums"
                              >
                                {t("common.pageShort", { page: rel.page_number })}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t("paperDrawer.variablesTitle", { count: data.variables.length })}
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {data.variables.map((pv) => (
                  <span
                    key={pv.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800"
                  >
                    <span className="font-medium">{pv.local_name}</span>
                    <span className="rounded bg-slate-200 px-1 py-0.2 text-[10px] text-slate-700">
                      {t(ROLE_KEY[pv.role])}
                    </span>
                  </span>
                ))}
              </div>
            </section>

            <section>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t("paperDrawer.claimsTitle", { count: data.claims.length })}
              </h4>
              <div className="space-y-2">
                {data.claims.map((claim) => (
                  <div key={claim.id} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium uppercase">{claim.claim_type}</span>
                        <GroundingBadge
                          compact
                          status={claim.grounding_status}
                          score={claim.grounding_score}
                          note={claim.grounding_note}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          openPdfAtPage(
                            data.paper.id,
                            claim.page_number,
                            claim.quote_snippet ?? claim.claim_text,
                            data.paper.title,
                          );
                          focusPaperDetail(null);
                        }}
                        title={t("pdfReader.openAtPage", { page: claim.page_number })}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-indigo-700 tabular-nums hover:border-indigo-300 hover:bg-indigo-50"
                      >
                        {t("common.pageShort", { page: claim.page_number })}
                      </button>
                    </div>
                    <p className="mt-1 text-slate-800">{claim.claim_text}</p>
                    {claim.quote_snippet && (
                      <blockquote className="mt-1.5 border-l-2 border-indigo-200 pl-2 text-[11px] italic text-slate-600">
                        “{claim.quote_snippet}”
                      </blockquote>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
