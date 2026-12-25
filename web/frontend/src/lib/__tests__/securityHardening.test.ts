import { beforeEach, describe, expect, it } from "vitest";
import { buildGraphSvg } from "@/features/graph-map/exportGraph";
import { buildApaScaleTableHtml, buildApaScaleTableLatex } from "@/features/scale-matrix/apaTable";
import {
  BYOK_SESSION_KEY,
  BYOK_STORAGE_KEY,
  clearByokApiKey,
  loadByokConfig,
  saveByokConfig,
} from "@/lib/byok";
import { safeHttpUrl } from "@/lib/safeUrl";
import type { ScaleMatrixRow } from "@/types/contracts";

describe("web security hardening", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("stores API key only in sessionStorage when sessionOnlyKey is enabled", () => {
    saveByokConfig({
      provider: "openai",
      model: "gpt-4o-mini",
      apiKey: "sk-session-secret-1234",
      sessionOnlyKey: true,
    });

    const localRaw = JSON.parse(window.localStorage.getItem(BYOK_STORAGE_KEY) ?? "{}");
    expect(localRaw.apiKey).toBe("");
    expect(localRaw.sessionOnlyKey).toBe(true);
    expect(window.sessionStorage.getItem(BYOK_SESSION_KEY)).toBe("sk-session-secret-1234");
    expect(loadByokConfig().apiKey).toBe("sk-session-secret-1234");

    clearByokApiKey();
    expect(window.sessionStorage.getItem(BYOK_SESSION_KEY)).toBeNull();
    expect(loadByokConfig().apiKey).toBe("");
  });

  it("escapes HTML, LaTeX, and SVG XML special characters including single quotes", () => {
    const row: ScaleMatrixRow = {
      scale_id: "s1",
      paper_id: "p1",
      paper_title: "Paper",
      authors: ["O'Connor, Jane"],
      year: 2024,
      variable_id: "v1",
      variable_label: "X^{2}~y",
      scale_name: "<script>alert('xss')</script>",
      original_authors: null,
      original_year: null,
      item_count: 5,
      cronbach_alpha: 0.88,
      composite_reliability: 0.9,
      ave: 0.65,
      response_format: null,
      sample_size: 200,
      sample_population: null,
      statistical_methods: [],
      research_design: null,
      page_number: 1,
      quote_snippet: null,
      grounding_status: "verified",
      grounding_score: 1,
      grounding_note: null,
    };

    const html = buildApaScaleTableHtml([row], { title: "T'1", note: "N" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&#39;");

    const latex = buildApaScaleTableLatex([row], { title: "T", note: "N" });
    expect(latex).toContain("\\{");
    expect(latex).toContain("\\}");
    expect(latex).toContain("\\textasciicircum{}");
    expect(latex).toContain("\\textasciitilde{}");

    const svg = buildGraphSvg(
      [
        {
          variable_id: "v1",
          canonical_name: "n",
          display_label: "O'Malley <tag>",
          domain_tag: null,
          paper_count: 2,
          roles_seen: [],
          degree_centrality: 0,
        },
      ],
      [],
      { v1: { x: 10, y: 10 } },
    );
    expect(svg).toContain("&#39;");
    expect(svg).toContain("&lt;tag&gt;");
    expect(svg).not.toContain("<tag>");
  });

  it("blocks dangerous URL schemes and allows https URLs", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeUndefined();
    expect(safeHttpUrl("https://doi.org/10.1000/xyz")).toBe("https://doi.org/10.1000/xyz");
  });
});
