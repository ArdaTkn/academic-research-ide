import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildGraphSvg, buildMermaidDiagram } from "@/features/graph-map/exportGraph";
import { ForestPlotCard } from "@/features/graph-map/ForestPlotCard";
import { NeuralMapCanvas } from "@/features/graph-map/NeuralMapCanvas";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  EdgeMetaAnalysisResponse,
  GraphEdge,
  GraphNode,
  NeuralMapResponse,
  ResearchGap,
} from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Faz 11: NeuralMapCanvas, ForestPlotCard, and Graph Export", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().setLocale("en");
    vi.restoreAllMocks();
  });

  it("exports Mermaid flowchart and warm-academic SVG cleanly", () => {
    const nodes: GraphNode[] = [
      {
        variable_id: "v1",
        canonical_name: "autonomy",
        display_label: "Autonomy",
        domain_tag: null,
        paper_count: 3,
        roles_seen: ["independent"],
        degree_centrality: 0.8,
      },
      {
        variable_id: "v2",
        canonical_name: "creativity",
        display_label: "Creativity",
        domain_tag: null,
        paper_count: 2,
        roles_seen: ["dependent"],
        degree_centrality: 0.6,
      },
    ];
    const edges: GraphEdge[] = [
      {
        edge_key: "v1->v2",
        source_variable_id: "v1",
        target_variable_id: "v2",
        total_studies: 2,
        positive_count: 2,
        negative_count: 0,
        insignificant_count: 0,
        mixed_count: 0,
        curvilinear_count: 0,
        dominant_direction: "positive",
        has_contradiction: false,
        relationship_ids: ["r1", "r2"],
      },
    ];
    const gaps: ResearchGap[] = [
      {
        source_variable_id: "v2",
        source_label: "Creativity",
        target_variable_id: "v1",
        target_label: "Autonomy",
        co_occurrence_neighbors: 1,
        direct_study_count: 0,
        gap_score: 0.72,
        rationale: "Unexplored feedback loop",
      },
    ];

    const mmd = buildMermaidDiagram(nodes, edges, gaps);
    expect(mmd).toContain("flowchart LR");
    expect(mmd).toContain('Autonomy (n=3)');
    expect(mmd).toContain('positive (2)');
    expect(mmd).toContain('Gap 0.72');

    const svg = buildGraphSvg(nodes, edges, {
      v1: { x: 20, y: 40 },
      v2: { x: 320, y: 40 },
    });
    expect(svg).toContain("<svg");
    expect(svg).toContain("#f3ece0");
    expect(svg).toContain("Autonomy");
    expect(svg).toContain("Creativity");
  });

  it("renders NeuralMapCanvas, fires 1st/2nd-order impulses, and toggles layers", async () => {
    const sampleNeural: NeuralMapResponse = {
      nodes: [
        {
          id: "var:v1",
          kind: "concept",
          label: "Psychological Safety",
          subtitle: "2 papers",
          weight: 2.0,
          paper_id: null,
          variable_id: "v1",
          page_number: null,
          year: null,
          grounding_status: null,
          quote_snippet: null,
        },
        {
          id: "var:v2",
          kind: "concept",
          label: "Team Learning",
          subtitle: "2 papers",
          weight: 1.5,
          paper_id: null,
          variable_id: "v2",
          page_number: null,
          year: null,
          grounding_status: null,
          quote_snippet: null,
        },
        {
          id: "paper:p1",
          kind: "paper",
          label: "Edmondson (2024)",
          subtitle: "Administrative Science",
          weight: 1.4,
          paper_id: "p1",
          variable_id: null,
          page_number: 1,
          year: 2024,
          grounding_status: null,
          quote_snippet: null,
        },
        {
          id: "claim:c1",
          kind: "claim",
          label: "Safety improves learning behavior",
          subtitle: "Results",
          weight: 0.9,
          paper_id: "p1",
          variable_id: null,
          page_number: 5,
          year: 2024,
          grounding_status: "verified",
          quote_snippet: "Safety significantly predicted team learning.",
        },
      ],
      synapses: [
        {
          id: "causal:v1->v2",
          source: "var:v1",
          target: "var:v2",
          kind: "causal",
          weight: 0.9,
          direction: "positive",
          has_contradiction: false,
          label: "2 studies",
        },
        {
          id: "m:p1->v1",
          source: "paper:p1",
          target: "var:v1",
          kind: "mentions",
          weight: 0.6,
          direction: null,
          has_contradiction: false,
          label: "independent",
        },
        {
          id: "sc:p1->c1",
          source: "paper:p1",
          target: "claim:c1",
          kind: "supports_claim",
          weight: 0.7,
          direction: null,
          has_contradiction: false,
          label: "main_finding",
        },
      ],
      stats: {
        concept_count: 2,
        paper_count: 1,
        claim_count: 1,
        synapse_count: 3,
        semantic_bridges: 0,
      },
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(sampleNeural), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const onFocusCausalNode = vi.fn();
    renderWithQuery(<NeuralMapCanvas projectId={null} onFocusCausalNode={onFocusCausalNode} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Psychological Safety" })).toBeInTheDocument();
    });
    expect(
      screen.getByText("2 concepts · 1 papers · 1 claims · 0 semantic bridges"),
    ).toBeInTheDocument();

    // Norona tiklayinca 1. derece (v2, p1 -> 2) ve 2. derece (c1 -> 1) sinaps atesleyip odak dugmesi gostermeli
    fireEvent.click(screen.getByRole("button", { name: "Psychological Safety" }));

    expect(
      screen.getByText("Synaptic firing: 2 direct · 1 2nd-order connections"),
    ).toBeInTheDocument();

    const focusBtn = screen.getByRole("button", { name: "Focus in Causal Map" });
    fireEvent.click(focusBtn);
    expect(onFocusCausalNode).toHaveBeenCalledWith("v1");

    // Papers katmani kapatilinca makale noronu gizlenmeli
    fireEvent.click(screen.getByRole("button", { name: "Papers" }));
    expect(screen.queryByRole("button", { name: "Edmondson (2024)" })).not.toBeInTheDocument();
  });

  it("renders ForestPlotCard with SVG diamonds, heterogeneity badge, and mixed metric warning", async () => {
    const sampleMeta: EdgeMetaAnalysisResponse = {
      edge_key: "v1->v2",
      source_label: "Autonomy",
      target_label: "Creativity",
      study_count: 2,
      total_sample_size: 400,
      pooled_effect: 0.36,
      ci_low: 0.27,
      ci_high: 0.45,
      heterogeneity_q: 2.4,
      heterogeneity_i2: 58.3,
      metrics_seen: ["beta", "r"],
      mixed_metrics_warning: true,
      studies: [
        {
          relationship_id: "rel-1",
          paper_id: "p1",
          paper_title: "Study Alpha",
          authors: ["Ada Lovelace"],
          year: 2023,
          sample_size: 220,
          effect_size: 0.44,
          effect_metric: "beta",
          direction: "positive",
          standard_error: 0.06,
          ci_low: 0.32,
          ci_high: 0.56,
          weight_pct: 55.0,
          estimated_se: false,
          page_number: 4,
        },
        {
          relationship_id: "rel-2",
          paper_id: "p2",
          paper_title: "Study Beta",
          authors: ["Alan Turing"],
          year: 2024,
          sample_size: 180,
          effect_size: 0.26,
          effect_metric: "r",
          direction: "positive",
          standard_error: 0.07,
          ci_low: 0.12,
          ci_high: 0.4,
          weight_pct: 45.0,
          estimated_se: false,
          page_number: 7,
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(sampleMeta), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { container } = renderWithQuery(<ForestPlotCard edgeKey="v1->v2" projectId={null} />);

    await waitFor(() => {
      expect(screen.getByText("I² = 58.3%")).toBeInTheDocument();
    });
    expect(screen.getByText("Edge Forest Plot (Meta-Synthesis)")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Mixed effect metrics detected (beta, r); interpret pooled value with caution.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Pooled Effect")).toBeInTheDocument();
    expect(screen.getByText("0.36 [0.27, 0.45]")).toBeInTheDocument();
    expect(container.querySelector("polygon")).not.toBeNull();
  });
});
