import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardTab } from "@/features/dashboard/DashboardTab";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { OverviewAnalyticsResponse } from "@/types/contracts";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Faz 11: DashboardTab Overview Analytics", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().setLocale("en");
    useWorkspaceStore.setState({
      activeTab: "overview",
      activeProjectId: "proj-1",
      graphViewMode: "causal",
      selectedVariableId: null,
      isPrismaModalOpen: false,
    });
    vi.restoreAllMocks();
  });

  it("renders KPIs, year bars, methods, constructs and supports navigation actions", async () => {
    const sampleOverview: OverviewAnalyticsResponse = {
      project_id: "proj-1",
      total_papers: 12,
      completed_papers: 11,
      total_variables: 9,
      total_relationships: 14,
      total_scales: 7,
      total_claims: 28,
      total_drafts: 3,
      grounding_verified_pct: 64.0,
      grounding_partial_pct: 24.0,
      grounding_unverified_pct: 12.0,
      contradiction_count: 2,
      gap_count: 4,
      papers_by_year: [
        { year: 2022, count: 3 },
        { year: 2024, count: 8 },
      ],
      top_methods: [
        { method: "SEM", count: 7 },
        { method: "Hierarchical Regression", count: 4 },
      ],
      top_variables: [
        { variable_id: "v-lead", display_label: "Transformational Leadership", paper_count: 6 },
      ],
      top_gaps: [
        {
          source_variable_id: "v-lead",
          source_label: "Transformational Leadership",
          target_variable_id: "v-burn",
          target_label: "Burnout",
          co_occurrence_neighbors: 2,
          direct_study_count: 0,
          gap_score: 0.85,
          rationale: "Two shared mediators with zero direct studies.",
        },
      ],
      prisma_summary: null,
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(sampleOverview), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    renderWithQuery(<DashboardTab />);

    await waitFor(() => {
      expect(screen.getByText("Verified (64%)")).toBeInTheDocument();
    });
    expect(screen.getByText("SEM")).toBeInTheDocument();
    expect(screen.getByText("2024")).toBeInTheDocument();
    expect(screen.getByText("Transformational Leadership ↔ Burnout")).toBeInTheDocument();

    // PRISMA modal acma dugmesi
    fireEvent.click(screen.getByRole("button", { name: "Open PRISMA Flow" }));
    expect(useWorkspaceStore.getState().isPrismaModalOpen).toBe(true);

    // En cok calisilan kavrama tiklama -> graph sekmesi + degisken secimi
    fireEvent.click(screen.getByRole("button", { name: /^Transformational Leadership\s*6$/ }));
    expect(useWorkspaceStore.getState().activeTab).toBe("graph");
    expect(useWorkspaceStore.getState().selectedVariableId).toBe("v-lead");

    // Noron Haritasini kesfet dugmesi -> neural mod
    fireEvent.click(screen.getByRole("button", { name: "Explore Neural Map" }));
    expect(useWorkspaceStore.getState().graphViewMode).toBe("neural");
    expect(useWorkspaceStore.getState().activeTab).toBe("graph");
  });
});
