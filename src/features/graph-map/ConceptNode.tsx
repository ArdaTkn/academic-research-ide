import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { useI18n, type TranslationKey } from "@/i18n";
import type { VariableRole } from "@/types/contracts";

export interface ConceptNodeData extends Record<string, unknown> {
  variable_id: string;
  label: string;
  paper_count: number;
  roles_seen: VariableRole[];
  degree_centrality: number;
  is_gap_endpoint: boolean;
  dimmed?: boolean;
}

export type ConceptFlowNode = Node<ConceptNodeData, "concept">;

const ROLE_META: Record<
  VariableRole,
  { short: string; titleKey: TranslationKey; pill: string; accent: string }
> = {
  independent: {
    short: "IV",
    titleKey: "graph.role.independent",
    pill: "border-[#dfc088] bg-[#f7ebd4]/80 text-[#7b460c]",
    accent: "bg-[#935711]",
  },
  dependent: {
    short: "DV",
    titleKey: "graph.role.dependent",
    pill: "border-[#bad2b5] bg-[#ebf2ea] text-[#245233]",
    accent: "bg-[#2f6842]",
  },
  mediator: {
    short: "Med",
    titleKey: "graph.role.mediator",
    pill: "border-[#c4b5d1] bg-[#efeaf2] text-[#4a3256]",
    accent: "bg-[#6d4c7d]",
  },
  moderator: {
    short: "Mod",
    titleKey: "graph.role.moderator",
    pill: "border-[#b1cdd1] bg-[#e6eff0] text-[#20454e]",
    accent: "bg-[#2f6773]",
  },
  control: {
    short: "Ctrl",
    titleKey: "graph.role.control",
    pill: "border-[#dfd5c3] bg-[#ece3d2]/80 text-[#5f5242]",
    accent: "bg-[#968772]",
  },
  outcome: {
    short: "Out",
    titleKey: "graph.role.outcome",
    pill: "border-[#bad2b5] bg-[#ebf2ea] text-[#245233]",
    accent: "bg-[#3d7a4f]",
  },
};

function ConceptNodeComponent({ data, selected }: NodeProps<ConceptFlowNode>) {
  const { t } = useI18n();
  const primaryRole = data.roles_seen[0];
  const accentClass = data.is_gap_endpoint
    ? "bg-[#2f6773]"
    : primaryRole
      ? ROLE_META[primaryRole].accent
      : "bg-[#968772]";

  const cardRing = selected
    ? "border-[#935711] bg-[#fcf9f3] ring-2 ring-[#935711]/25 shadow-md"
    : data.is_gap_endpoint
      ? "border-[#5a919a] bg-[#faf6ee] ring-2 ring-[#5a919a]/25 shadow-sm"
      : "border-[#d8cbb5] bg-[#faf6ee] hover:-translate-y-0.5 hover:border-[#b89f79] hover:shadow-md shadow-xs";

  return (
    <div
      className={`group relative flex min-w-[228px] max-w-[260px] items-stretch overflow-hidden rounded-2xl border transition-all duration-150 ${cardRing} ${
        data.dimmed ? "opacity-35" : "opacity-100"
      }`}
    >
      <div className={`w-1 shrink-0 ${accentClass}`} />

      <div className="min-w-0 flex-1 px-3.5 py-3">
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2.5 !w-2.5 !border-2 !border-[#faf6ee] !bg-[#968772] transition group-hover:!bg-[#935711]"
        />

        <div className="flex items-start justify-between gap-2">
          <div className="line-clamp-2 text-[13px] font-semibold leading-snug text-[#2b241b]">
            {data.label}
          </div>
          <span
            className="shrink-0 rounded-full border border-[#dfd5c3] bg-[#efe7d8] px-2 py-0.5 text-[10px] font-semibold text-[#5f5242] tabular-nums"
            title={t("graph.node.papers", { count: data.paper_count })}
          >
            {t("graph.node.papers", { count: data.paper_count })}
          </span>
        </div>

        {(data.roles_seen.length > 0 || data.is_gap_endpoint) && (
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {data.roles_seen.map((role) => {
              const meta = ROLE_META[role];
              return (
                <span
                  key={role}
                  title={t(meta.titleKey)}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none ${meta.pill}`}
                >
                  {meta.short}
                </span>
              );
            })}
            {data.is_gap_endpoint && (
              <span className="rounded-full border border-[#b1cdd1] bg-[#e6eff0] px-2 py-0.5 text-[10px] font-semibold leading-none text-[#20454e]">
                {t("graph.node.gapCandidate")}
              </span>
            )}
          </div>
        )}

        <Handle
          type="source"
          position={Position.Right}
          className="!h-2.5 !w-2.5 !border-2 !border-[#faf6ee] !bg-[#935711]"
        />
      </div>
    </div>
  );
}

export const ConceptNode = memo(ConceptNodeComponent);
