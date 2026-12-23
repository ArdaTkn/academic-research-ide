import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  Copy,
  Eraser,
  FileText,
  Loader2,
  MessageSquareText,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { apiClient, ApiClientError } from "@/api/client";
import { GroundingBadge } from "@/components/GroundingBadge";
import { useI18n } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { QAAnswerResponse, QACitation } from "@/types/contracts";

function renderInlineMarkdown(line: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#2b241b]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-[#efe7d8] px-1 py-0.5 font-mono text-[11px] text-[#7b460c]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderChatAnswerMarkdown(md: string): ReactNode {
  const blocks = md.split(/\n{2,}/);
  return blocks.map((block, blockIdx) => {
    const lines = block.split("\n").map((l) => l.trimEnd());
    const isList = lines.every((l) => /^[-*]\s+/.test(l.trim()));
    if (isList) {
      return (
        <ul key={blockIdx} className="list-disc space-y-1 pl-4">
          {lines.map((line, i) => (
            <li key={i}>{renderInlineMarkdown(line.trim().replace(/^[-*]\s+/, ""))}</li>
          ))}
        </ul>
      );
    }
    return (
      <p key={blockIdx} className="leading-relaxed">
        {lines.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderInlineMarkdown(line)}
          </Fragment>
        ))}
      </p>
    );
  });
}

interface ChatTurnItem {
  id: string;
  question: string;
  response?: QAAnswerResponse;
  error?: string;
}

export function LiteratureChatDrawer() {
  const { t, locale } = useI18n();
  const isOpen = useWorkspaceStore((s) => s.isChatDrawerOpen);
  const setOpen = useWorkspaceStore((s) => s.setChatDrawerOpen);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const focusPaperDetail = useWorkspaceStore((s) => s.focusPaperDetail);
  const openPdfAtPage = useWorkspaceStore((s) => s.openPdfAtPage);

  const [question, setQuestion] = useState("");
  const [useLlm, setUseLlm] = useState(true);
  const [turns, setTurns] = useState<ChatTurnItem[]>([]);
  const [copiedCiteKey, setCopiedCiteKey] = useState<string | null>(null);
  const userToggledLlmRef = useRef(false);

  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => apiClient.getConfig(),
    enabled: isOpen,
  });

  useEffect(() => {
    if (!userToggledLlmRef.current && configQuery.data?.ai_mode === "library_only") {
      setUseLlm(false);
    }
  }, [configQuery.data?.ai_mode]);

  const askMutation = useMutation({
    mutationFn: (q: string) => {
      const history = turns.slice(-3).flatMap((turn) => {
        const list: Array<{ role: "user" | "assistant"; content: string }> = [
          { role: "user", content: turn.question },
        ];
        if (turn.response) {
          list.push({ role: "assistant", content: turn.response.answer_markdown });
        }
        return list;
      });
      return apiClient.askLiteraturePool({
        question: q,
        project_id: activeProjectId,
        use_llm: useLlm,
        history,
        locale,
      });
    },
    onSuccess: (res) => {
      setTurns((prev) => [
        ...prev,
        { id: `${Date.now()}`, question: res.question, response: res },
      ]);
      setQuestion("");
    },
    onError: (err, q) => {
      const msg =
        err instanceof ApiClientError ? `${err.error_code}: ${err.message}` : t("sidebar.loadFailed");
      setTurns((prev) => [...prev, { id: `${Date.now()}`, question: q, error: msg }]);
    },
  });

  if (!isOpen) return null;

  const submitQuestion = (rawQ?: string) => {
    const cleaned = (rawQ ?? question).trim();
    if (cleaned.length < 2 || askMutation.isPending) return;
    askMutation.mutate(cleaned);
  };

  const handleCopyCitation = (cite: QACitation) => {
    const token = cite.citation_key
      ? `[@${cite.citation_key}, ${locale === "tr" ? "s." : "p."} ${cite.page_number}]`
      : `(${cite.paper_title}, ${locale === "tr" ? "s." : "p."} ${cite.page_number})`;
    void navigator.clipboard?.writeText?.(token);
    const id = `${cite.paper_id}-${cite.page_number}-${cite.citation_index}`;
    setCopiedCiteKey(id);
    setTimeout(() => setCopiedCiteKey(null), 1600);
  };

  return (
    <div
      role="dialog"
      aria-label={t("qa.title")}
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl"
    >
      <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
              <MessageSquareText className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-academic text-sm font-semibold text-slate-900">
                {t("qa.title")}
              </h2>
              <p className="text-[11px] text-slate-500">{t("qa.subtitle")}</p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => setTurns([])}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                title={t("qa.clearHistory")}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>{t("qa.clearHistory")}</span>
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

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
            {activeProjectId ? t("qa.scopeProject") : t("qa.scopeAll")}
          </span>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                userToggledLlmRef.current = true;
                setUseLlm(true);
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                useLlm ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600"
              }`}
            >
              <Sparkles className="h-3 w-3" />
              <span>{t("qa.modeLlm")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                userToggledLlmRef.current = true;
                setUseLlm(false);
              }}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                !useLlm ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600"
              }`}
            >
              {t("qa.modeFast")}
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {turns.length === 0 && !askMutation.isPending ? (
          <div className="space-y-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-5 text-xs text-slate-600">
            <p className="leading-relaxed">{t("qa.emptyState")}</p>
            <div className="space-y-1.5">
              {[t("qa.suggestion1"), t("qa.suggestion2")].map((sug) => (
                <button
                  key={sug}
                  type="button"
                  onClick={() => submitQuestion(sug)}
                  className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-[11px] text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  {sug}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className="space-y-2.5">
              <div className="ml-6 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs font-medium text-slate-900">
                {turn.question}
              </div>

              {turn.error ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  {turn.error}
                </div>
              ) : turn.response ? (
                <div className="space-y-3 rounded-xl border border-[#dfd5c3] bg-[#f3ece0]/65 p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[10px] text-[#746653]">
                    <span className="font-mono">{turn.response.model_used}</span>
                  </div>

                  <div className="space-y-2 text-[#2b241b]">
                    {renderChatAnswerMarkdown(turn.response.answer_markdown)}
                  </div>

                  {turn.response.citations.length > 0 && (
                    <div className="space-y-2 border-t border-slate-200 pt-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {t("qa.sourcesHeading", { count: turn.response.citations.length })}
                      </div>
                      {turn.response.citations.map((cite) => {
                        const copyId = `${cite.paper_id}-${cite.page_number}-${cite.citation_index}`;
                        return (
                          <div
                            key={copyId}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 font-semibold text-slate-900">
                                <span className="mr-1.5 text-indigo-700">[{cite.citation_index}]</span>
                                <span className="truncate">{cite.paper_title}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <GroundingBadge compact status={cite.grounding_status} score={cite.relevance_score} />
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPdfAtPage(
                                      cite.paper_id,
                                      cite.page_number,
                                      cite.quote_snippet,
                                      cite.paper_title,
                                    )
                                  }
                                  title={t("pdfReader.openAtPage", { page: cite.page_number })}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 tabular-nums hover:border-indigo-300 hover:bg-indigo-50"
                                >
                                  <FileText className="h-3 w-3" />
                                  <span>{t("common.pageShort", { page: cite.page_number })}</span>
                                </button>
                              </div>
                            </div>

                            <p className="mt-1 line-clamp-3 italic text-slate-600">
                              “{cite.quote_snippet}”
                            </p>

                            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
                              <button
                                type="button"
                                onClick={() => focusPaperDetail(cite.paper_id)}
                                className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline"
                              >
                                <BookOpen className="h-3 w-3" />
                                <span>{t("audit.inspectSourcePaper")}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyCitation(cite)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700 hover:bg-slate-100"
                              >
                                {copiedCiteKey === copyId ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                <span>
                                  {copiedCiteKey === copyId
                                    ? t("qa.copiedCitation")
                                    : t("qa.copyCitation")}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ))
        )}

        {askMutation.isPending && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>{t("qa.asking")}</span>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion();
        }}
        className="border-t border-slate-200 bg-slate-50/70 p-4"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={t("qa.placeholder")}
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={question.trim().length < 2 || askMutation.isPending}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{t("qa.askButton")}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
