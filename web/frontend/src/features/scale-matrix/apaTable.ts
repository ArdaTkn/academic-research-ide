import type { ScaleMatrixRow } from "@/types/contracts";

function fmtNum(val: number | null, digits = 2): string {
  return val === null || val === undefined ? "—" : val.toFixed(digits);
}

function fmtAuthorsYear(row: ScaleMatrixRow): string {
  const firstAuthor = row.authors[0]?.split(",")[0] ?? "Anon.";
  return row.year ? `${firstAuthor} (${row.year})` : firstAuthor;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeLatex(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/&/g, "\\&")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .replace(/#/g, "\\#")
    .replace(/\$/g, "\\$")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/~/g, "\\textasciitilde{}");
}

export function buildApaScaleTableHtml(
  rows: ScaleMatrixRow[],
  options: { title: string; note: string },
): string {
  const bodyRows = rows
    .map(
      (r) => `      <tr>
        <td style="padding:6px 8px;">${escapeHtml(r.scale_name)}</td>
        <td style="padding:6px 8px;">${escapeHtml(r.variable_label ?? "—")}</td>
        <td style="padding:6px 8px;text-align:right;">${fmtNum(r.cronbach_alpha, 2)}</td>
        <td style="padding:6px 8px;text-align:right;">${fmtNum(r.composite_reliability, 2)}</td>
        <td style="padding:6px 8px;text-align:right;">${fmtNum(r.ave, 2)}</td>
        <td style="padding:6px 8px;text-align:right;">${r.item_count ?? "—"}</td>
        <td style="padding:6px 8px;text-align:right;">${r.sample_size ?? "—"}</td>
        <td style="padding:6px 8px;">${escapeHtml(fmtAuthorsYear(r))}</td>
      </tr>`,
    )
    .join("\n");

  return `<div style="font-family:Georgia,serif;color:#222;">
  <p style="margin:0 0 4px 0;font-weight:700;">Table 1</p>
  <p style="margin:0 0 8px 0;font-style:italic;">${escapeHtml(options.title)}</p>
  <table style="border-collapse:collapse;width:100%;font-size:11pt;border-top:1.5px solid #000;border-bottom:1.5px solid #000;">
    <thead>
      <tr style="border-bottom:1px solid #000;">
        <th style="padding:6px 8px;text-align:left;">Instrument</th>
        <th style="padding:6px 8px;text-align:left;">Construct</th>
        <th style="padding:6px 8px;text-align:right;">α</th>
        <th style="padding:6px 8px;text-align:right;">CR</th>
        <th style="padding:6px 8px;text-align:right;">AVE</th>
        <th style="padding:6px 8px;text-align:right;">Items</th>
        <th style="padding:6px 8px;text-align:right;">N</th>
        <th style="padding:6px 8px;text-align:left;">Study</th>
      </tr>
    </thead>
    <tbody>
${bodyRows}
    </tbody>
  </table>
  <p style="margin:6px 0 0 0;font-size:10pt;"><em>${escapeHtml(options.note)}</em></p>
</div>`;
}

export function buildApaScaleTableMarkdown(
  rows: ScaleMatrixRow[],
  options: { title: string; note: string },
): string {
  const lines = [
    `**Table 1**`,
    `*${options.title}*`,
    "",
    "| Instrument | Construct | α | CR | AVE | Items | N | Study |",
    "|---|---|---:|---:|---:|---:|---:|---|",
  ];
  for (const r of rows) {
    lines.push(
      `| ${r.scale_name.replace(/\|/g, "\\|")} | ${(r.variable_label ?? "—").replace(/\|/g, "\\|")} | ${fmtNum(r.cronbach_alpha, 2)} | ${fmtNum(r.composite_reliability, 2)} | ${fmtNum(r.ave, 2)} | ${r.item_count ?? "—"} | ${r.sample_size ?? "—"} | ${fmtAuthorsYear(r)} |`,
    );
  }
  lines.push("", `*${options.note}*`);
  return lines.join("\n");
}

export function buildApaScaleTableLatex(
  rows: ScaleMatrixRow[],
  options: { title: string; note: string },
): string {
  const rowLines = rows
    .map(
      (r) =>
        `  ${escapeLatex(r.scale_name)} & ${escapeLatex(r.variable_label ?? "---")} & ${fmtNum(r.cronbach_alpha, 2)} & ${fmtNum(r.composite_reliability, 2)} & ${fmtNum(r.ave, 2)} & ${r.item_count ?? "---"} & ${r.sample_size ?? "---"} & ${escapeLatex(fmtAuthorsYear(r))} \\\\`,
    )
    .join("\n");

  return [
    "\\begin{table}[htbp]",
    "  \\centering",
    `  \\caption{${escapeLatex(options.title)}}`,
    "  \\begin{tabular}{llrrrrrl}",
    "    \\hline",
    "    Instrument & Construct & $\\alpha$ & CR & AVE & Items & $N$ & Study \\\\",
    "    \\hline",
    rowLines,
    "    \\hline",
    "  \\end{tabular}",
    `  \\\\[4pt]\\footnotesize{\\textit{${escapeLatex(options.note)}}}`,
    "\\end{table}",
  ].join("\n");
}
