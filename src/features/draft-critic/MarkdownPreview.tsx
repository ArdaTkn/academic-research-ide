import type { ReactNode } from "react";
import type { MarkdownParagraph } from "@/features/draft-critic/paragraphs";
import { useI18n, type TranslationKey } from "@/i18n";
import type { AuditOverallStatus, AuditResult } from "@/types/contracts";

export interface CitationLookupEntry {
  paperId: string | null;
  title: string;
  inlineLabel: string;
}

interface MarkdownPreviewProps {
  paragraphs: MarkdownParagraph[];
  auditsByIndex: Map<number, AuditResult>;
  activeParagraphIndex: number;
  onSelectParagraph: (index: number) => void;
  citationLookup?: Map<string, CitationLookupEntry>;
  onClickCitation?: (paperId: string) => void;
  fontClass?: string;
}

const STATUS_LABEL_KEY: Record<AuditOverallStatus, TranslationKey> = {
  supported: "audit.status.supported",
  warning: "audit.status.warning",
  contradicted: "audit.status.contradicted",
  unsupported: "audit.status.unsupported",
};

const STATUS_BORDER: Record<AuditOverallStatus, string> = {
  supported: "border-l-emerald-500",
  warning: "border-l-amber-500",
  contradicted: "border-l-rose-500",
  unsupported: "border-l-orange-500",
};

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[@[^\]]+\])/g;
const CITATION_KEY_RE = /@([A-Za-z0-9_.:-]+)/g;

function renderInline(
  text: string,
  citationLookup: Map<string, CitationLookupEntry> | undefined,
  onClickCitation: ((paperId: string) => void) | undefined,
): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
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
        <code
          key={idx}
          className="rounded border border-slate-200 bg-slate-100 px-1 py-0.2 font-mono text-[0.88em] text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("[@") && part.endsWith("]")) {
      const keys = Array.from(part.matchAll(CITATION_KEY_RE)).map((m) => m[1]);
      const firstKey = keys[0] ?? "";
      const meta = citationLookup?.get(firstKey);
      const label =
        keys.length === 1 && meta?.inlineLabel ? meta.inlineLabel : part;
      const clickablePaperId = meta?.paperId ?? null;

      if (clickablePaperId && onClickCitation) {
        return (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClickCitation(clickablePaperId);
            }}
            title={meta?.title ?? part}
            className="mx-0.5 inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.2 font-mono text-[0.82em] font-medium text-indigo-800 hover:bg-indigo-100"
          >
            {label}
          </button>
        );
      }

      return (
        <span
          key={idx}
          title={meta?.title ?? part}
          className="mx-0.5 inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.2 font-mono text-[0.82em] font-medium text-indigo-800"
        >
          {label}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderBlock(
  blockText: string,
  citationLookup: Map<string, CitationLookupEntry> | undefined,
  onClickCitation: ((paperId: string) => void) | undefined,
): ReactNode {
  const lines = blockText.split("\n");
  if (lines.length === 1) {
    const trimmed = lines[0].trim();
    if (trimmed.startsWith("### ")) {
      return (
        <h3 className="text-base font-semibold text-slate-900">
          {renderInline(trimmed.slice(4), citationLookup, onClickCitation)}
        </h3>
      );
    }
    if (trimmed.startsWith("## ")) {
      return (
        <h2 className="text-lg font-semibold text-slate-900">
          {renderInline(trimmed.slice(3), citationLookup, onClickCitation)}
        </h2>
      );
    }
    if (trimmed.startsWith("# ")) {
      return (
        <h1 className="text-xl font-bold text-slate-900">
          {renderInline(trimmed.slice(2), citationLookup, onClickCitation)}
        </h1>
      );
    }
  }

  if (lines.every((l) => l.trim().startsWith("> "))) {
    const quoteBody = lines.map((l) => l.trim().slice(2)).join(" ");
    return (
      <blockquote className="border-l-2 border-indigo-300 pl-3 italic text-slate-600">
        {renderInline(quoteBody, citationLookup, onClickCitation)}
      </blockquote>
    );
  }

  if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
    return (
      <ul className="list-disc space-y-1 pl-5">
        {lines.map((l, i) => (
          <li key={i}>{renderInline(l.trim().replace(/^[-*]\s+/, ""), citationLookup, onClickCitation)}</li>
        ))}
      </ul>
    );
  }

  if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
    return (
      <ol className="list-decimal space-y-1 pl-5">
        {lines.map((l, i) => (
          <li key={i}>{renderInline(l.trim().replace(/^\d+\.\s+/, ""), citationLookup, onClickCitation)}</li>
        ))}
      </ol>
    );
  }

  return (
    <p className="whitespace-pre-wrap">
      {renderInline(blockText, citationLookup, onClickCitation)}
    </p>
  );
}

export function MarkdownPreview({
  paragraphs,
  auditsByIndex,
  activeParagraphIndex,
  onSelectParagraph,
  citationLookup,
  onClickCitation,
  fontClass = "font-sans text-sm leading-relaxed",
}: MarkdownPreviewProps) {
  const { t } = useI18n();

  return (
    <div
      className={`flex-1 space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 text-slate-800 shadow-2xs ${fontClass}`}
    >
      {paragraphs.length === 0 ? (
        <p className="text-slate-400">{t("draft.previewEmpty")}</p>
      ) : (
        paragraphs.map((p) => {
          const audit = auditsByIndex.get(p.index);
          const isActive = p.index === activeParagraphIndex;
          const statusBorder = audit ? `border-l-4 ${STATUS_BORDER[audit.overall_status]}` : "";
          return (
            <div
              key={p.index}
              onClick={() => onSelectParagraph(p.index)}
              className={`cursor-pointer rounded-lg border p-3 transition ${statusBorder} ${
                isActive ? "border-indigo-300 bg-indigo-50/30" : "border-transparent hover:bg-slate-50"
              }`}
            >
              <div className="mb-1 flex items-center justify-between font-sans text-[10px] font-semibold text-slate-400">
                <span>{t("draft.paragraphHeading", { index: p.index + 1 })}</span>
                {audit && <span>{t(STATUS_LABEL_KEY[audit.overall_status])}</span>}
              </div>
              {renderBlock(p.text, citationLookup, onClickCitation)}
            </div>
          );
        })
      )}
    </div>
  );
}
