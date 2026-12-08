import { useQuery } from "@tanstack/react-query";
import { ArrowDown, Check, Copy, GitMerge, Loader2, X } from "lucide-react";
import { useState } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function PrismaSummaryModal() {
  const { t, formatNumber } = useI18n();
  const isOpen = useWorkspaceStore((s) => s.isPrismaModalOpen);
  const setOpen = useWorkspaceStore((s) => s.setPrismaModalOpen);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const [copied, setCopied] = useState(false);

  const prismaQuery = useQuery({
    queryKey: ["project-prisma", activeProjectId],
    queryFn: () => apiClient.getProjectPrisma(activeProjectId!),
    enabled: isOpen && Boolean(activeProjectId),
  });

  if (!isOpen || !activeProjectId) return null;

  const data = prismaQuery.data;

  const handleCopyMarkdown = () => {
    if (!data) return;
    const reasonsMd =
      data.exclusion_reasons.length > 0
        ? data.exclusion_reasons.map((r) => `  - ${r.reason}: ${r.count}`).join("\n")
        : `  - ${t("prisma.noExclusions")}`;
    const text = [
      `## PRISMA 2020 Summary — ${data.project_name}`,
      `- ${t("prisma.identified")}: ${data.identified}`,
      `- ${t("prisma.screened")}: ${data.screened} (${t("prisma.unscreened")}: ${data.unscreened})`,
      `- ${t("prisma.included")}: ${data.included}`,
      `- ${t("prisma.maybe")}: ${data.maybe}`,
      `- ${t("prisma.excluded")}: ${data.excluded}`,
      `- ${t("prisma.reasonsTitle")}:`,
      reasonsMd,
    ].join("\n");
    void navigator.clipboard?.writeText?.(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("prisma.title")}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
              <GitMerge className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-academic text-base font-semibold text-slate-900">
                {t("prisma.title")}
              </h2>
              <p className="text-xs text-slate-500">
                {t("prisma.subtitle", { project: data?.project_name ?? "…" })}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? t("prisma.copied") : t("prisma.copyMarkdown")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              aria-label={t("common.close")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {prismaQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t("sidebar.loadingPapers")}</span>
            </div>
          ) : prismaQuery.isError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
              {prismaQuery.error instanceof ApiClientError
                ? `${prismaQuery.error.error_code}: ${prismaQuery.error.message}`
                : t("sidebar.loadFailed")}
            </div>
          ) : data ? (
            <div className="space-y-3">
              {/* Katman 1: Identification */}
              <div className="mx-auto max-w-sm rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {t("prisma.identified")}
                </div>
                <div className="mt-1 font-academic text-2xl font-bold text-slate-900 tabular-nums">
                  {formatNumber(data.identified)}
                </div>
              </div>

              <div className="flex justify-center text-slate-400">
                <ArrowDown className="h-4 w-4" />
              </div>

              {/* Katman 2: Screening */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-800">
                    {t("prisma.screened")}
                  </div>
                  <div className="mt-1 font-academic text-xl font-bold text-indigo-900 tabular-nums">
                    {formatNumber(data.screened)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    {t("prisma.unscreened")}
                  </div>
                  <div className="mt-1 font-academic text-xl font-bold text-slate-800 tabular-nums">
                    {formatNumber(data.unscreened)}
                  </div>
                </div>
              </div>

              <div className="flex justify-center text-slate-400">
                <ArrowDown className="h-4 w-4" />
              </div>

              {/* Katman 3: Final Decisions */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                    {t("prisma.included")}
                  </div>
                  <div className="mt-1 font-academic text-2xl font-bold text-emerald-900 tabular-nums">
                    {formatNumber(data.included)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                    {t("prisma.maybe")}
                  </div>
                  <div className="mt-1 font-academic text-2xl font-bold text-amber-900 tabular-nums">
                    {formatNumber(data.maybe)}
                  </div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-800">
                    {t("prisma.excluded")}
                  </div>
                  <div className="mt-1 font-academic text-2xl font-bold text-rose-900 tabular-nums">
                    {formatNumber(data.excluded)}
                  </div>
                </div>
              </div>

              {/* Exclusion reasons breakdown */}
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t("prisma.reasonsTitle")}
                </div>
                {data.exclusion_reasons.length === 0 ? (
                  <p className="text-xs text-slate-500">{t("prisma.noExclusions")}</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {data.exclusion_reasons.map((item) => (
                      <li
                        key={item.reason}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5"
                      >
                        <span className="text-slate-800">{item.reason}</span>
                        <span className="rounded bg-rose-50 px-2 py-0.5 font-semibold text-rose-800 tabular-nums">
                          n = {formatNumber(item.count)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
