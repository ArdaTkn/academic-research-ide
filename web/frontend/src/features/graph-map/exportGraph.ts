import type { GraphEdge, GraphNode, ResearchGap } from "@/types/contracts";

function escapeMermaidId(raw: string): string {
  return `n_${raw.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function escapeLabel(raw: string): string {
  return raw.replace(/"/g, "'").replace(/[\r\n]+/g, " ");
}

export function buildMermaidDiagram(
  nodes: GraphNode[],
  edges: GraphEdge[],
  gaps: ResearchGap[] = [],
): string {
  const lines = ["flowchart LR"];
  for (const n of nodes) {
    lines.push(`  ${escapeMermaidId(n.variable_id)}["${escapeLabel(n.display_label)} (n=${n.paper_count})"]`);
  }
  for (const e of edges) {
    const label = e.has_contradiction
      ? `Contradiction (${e.total_studies})`
      : `${e.dominant_direction} (${e.total_studies})`;
    lines.push(
      `  ${escapeMermaidId(e.source_variable_id)} -->|"${label}"| ${escapeMermaidId(e.target_variable_id)}`,
    );
  }
  for (const g of gaps.slice(0, 6)) {
    lines.push(
      `  ${escapeMermaidId(g.source_variable_id)} -.->|"Gap ${g.gap_score.toFixed(2)}"| ${escapeMermaidId(g.target_variable_id)}`,
    );
  }
  return lines.join("\n");
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const SVG_EDGE_COLOR: Record<string, string> = {
  positive: "#2f6842",
  negative: "#a13428",
  insignificant: "#746653",
  mixed: "#b07817",
  curvilinear: "#6d4c7d",
};

export function buildGraphSvg(
  nodes: GraphNode[],
  edges: GraphEdge[],
  positions: Record<string, { x: number; y: number }>,
): string {
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="100%" height="100%" fill="#f3ece0"/></svg>`;
  }

  const nodeW = 210;
  const nodeH = 74;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const p = positions[n.variable_id] ?? { x: 0, y: 0 };
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + nodeW);
    maxY = Math.max(maxY, p.y + nodeH);
  }

  const pad = 48;
  const width = Math.max(480, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(280, Math.ceil(maxY - minY + pad * 2));
  const ox = -minX + pad;
  const oy = -minY + pad;

  const edgeEls = edges
    .map((e) => {
      const p1 = positions[e.source_variable_id];
      const p2 = positions[e.target_variable_id];
      if (!p1 || !p2) return "";
      const x1 = p1.x + ox + nodeW / 2;
      const y1 = p1.y + oy + nodeH / 2;
      const x2 = p2.x + ox + nodeW / 2;
      const y2 = p2.y + oy + nodeH / 2;
      const stroke = e.has_contradiction ? "#b07817" : SVG_EDGE_COLOR[e.dominant_direction] ?? "#746653";
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="2.2" marker-end="url(#arrow)" /><text x="${mx}" y="${my - 6}" font-family="sans-serif" font-size="11" font-weight="600" fill="${stroke}" text-anchor="middle">${escapeXml(e.dominant_direction)} (${e.total_studies})</text>`;
    })
    .join("");

  const nodeEls = nodes
    .map((n) => {
      const p = positions[n.variable_id] ?? { x: 0, y: 0 };
      const x = p.x + ox;
      const y = p.y + oy;
      return `<rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="12" fill="#faf6ee" stroke="#cfc2ac" stroke-width="1.5" /><text x="${x + 14}" y="${y + 28}" font-family="Georgia, serif" font-size="13" font-weight="600" fill="#2b241b">${escapeXml(n.display_label)}</text><text x="${x + 14}" y="${y + 50}" font-family="sans-serif" font-size="11" fill="#746653">n=${n.paper_count} papers</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#746653"/></marker></defs><rect width="100%" height="100%" fill="#f3ece0"/>${edgeEls}${nodeEls}</svg>`;
}

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    URL.revokeObjectURL(url);
  }
}
