import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PublishingHubTab } from "@/features/publishing/PublishingHubTab";
import {
  PUBLISHING_TOKENS_STORAGE_KEY,
  clearPublishingToken,
  loadPublishingTokens,
  savePublishingTokens,
} from "@/lib/publishingTokens";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("PublishingHubTab & browser-only publishing tokens", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    useWorkspaceStore.setState({ locale: "en" });
  });

  it("stores Zenodo/OSF/ORCID tokens strictly in browser localStorage", () => {
    savePublishingTokens({
      zenodoToken: "zen_local_123",
      zenodoSandbox: true,
      osfToken: "osf_local_456",
      orcidToken: "orcid_local_789",
    });
    expect(window.localStorage.getItem(PUBLISHING_TOKENS_STORAGE_KEY)).toContain("zen_local_123");
    expect(loadPublishingTokens().osfToken).toBe("osf_local_456");

    clearPublishingToken("zenodoToken");
    expect(loadPublishingTokens().zenodoToken).toBe("");
    expect(loadPublishingTokens().orcidToken).toBe("orcid_local_789");
  });

  it("renders synced works, 8-API chips, manual Scholar/ResearchGate links, and deposit tabs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/publishing/overview")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              profile: {
                orcid_id: "0000-0002-1825-0097",
                openalex_author_id: "A12345",
                semantic_scholar_id: null,
                display_name: "Ada Lovelace",
                affiliation: "METU",
                works_count: 10,
                cited_by_count: 250,
                h_index: 6,
                last_synced_at: "2026-12-23T19:00:00Z",
                updated_at: "2026-12-23T19:00:00Z",
              },
              publications: [
                {
                  id: "pub-1",
                  paper_id: null,
                  doi: "10.1000/demo",
                  title: "Remote Autonomy Study",
                  year: 2024,
                  venue: "J. Applied Psych",
                  work_type: "journal-article",
                  citation_count: 19,
                  is_open_access: true,
                  oa_url: "https://example.org/oa.pdf",
                  publication_status: "published_journal",
                  platforms: {
                    crossref: { found: true, label: "CrossRef", url: "https://doi.org/10.1000/demo", record_id: "10.1000/demo", status: "journal-article", citations: 19, error: null },
                    zenodo: { found: true, label: "Zenodo", url: "https://zenodo.org/records/1", record_id: "1", status: "archived", citations: null, error: null },
                  },
                  external_links: {
                    google_scholar: "https://scholar.google.com/scholar?q=10.1000%2Fdemo",
                    researchgate: "https://www.researchgate.net/search/publication?q=Remote",
                    academia: "https://www.academia.edu/search?q=Remote",
                  },
                  copyright_guidance: "Detected as Open Access.",
                  last_checked_at: "2026-12-23T19:00:00Z",
                  created_at: "2026-12-23T19:00:00Z",
                  updated_at: "2026-12-23T19:00:00Z",
                },
              ],
              deposits: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/papers")) {
        return Promise.resolve(
          new Response(JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    renderWithQuery(<PublishingHubTab />);

    await waitFor(() => {
      expect(screen.getByText("Remote Autonomy Study")).toBeInTheDocument();
    });
    expect(screen.getByText("CrossRef")).toBeInTheDocument();
    expect(screen.getByText("Zenodo")).toBeInTheDocument();
    expect(screen.getByText("Google Scholar")).toBeInTheDocument();
    expect(screen.getByText("ResearchGate")).toBeInTheDocument();
    expect(screen.getByText("h-index: 6")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "arXiv / Journal ZIP" }));
    expect(screen.getByRole("button", { name: "Download Submission ZIP" })).toBeInTheDocument();
  });
});
