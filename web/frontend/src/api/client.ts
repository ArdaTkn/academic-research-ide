import { translate } from "@/i18n";
import { getByokHeaders } from "@/lib/byok";
import { getAccessToken } from "@/lib/supabase";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type {
  AcademicProfilePayload,
  AcademicProfileResponse,
  AcademicSyncRequest,
  AcademicSyncResponse,
  ApiError,
  AuditFinding,
  AuditParagraphRequest,
  AuditResult,
  AutopilotDraftRequest,
  AutopilotDraftResponse,
  AutopilotHarvestRequest,
  AutopilotHarvestResponse,
  AutopilotImportRequest,
  AutopilotImportResponse,
  AutopilotSynthesisResponse,
  AutopilotSynthesizeRequest,
  BibliographyResponse,
  CitationImportResult,
  CitationStyle,
  CitationSuggestion,
  ConfigPatchRequest,
  ConfigResponse,
  ConnectionTestRequest,
  ConnectionTestResponse,
  ContradictionCluster,
  DeleteDraftResponse,
  DeletePaperResponse,
  DeleteReferenceResponse,
  DemoSeedResponse,
  DepositRecordResponse,
  DoiLookupResponse,
  Draft,
  DraftCreateRequest,
  DraftExportFormat,
  DraftUpdateRequest,
  EdgeMetaAnalysisResponse,
  ExternalReference,
  GapProposalRequest,
  GapProposalResponse,
  GraphResponse,
  HealthResponse,
  IngestionJob,
  IngestionStatus,
  JournalMatchRequest,
  JournalMatchResponse,
  MetadataEnrichResponse,
  MethodCountItem,
  NeuralMapResponse,
  OrcidPushRequest,
  OverviewAnalyticsResponse,
  PaginatedResponse,
  Paper,
  PaperDetailResponse,
  PaperNote,
  PaperNoteCreateRequest,
  PaperNoteDeleteResponse,
  PaperNoteUpdateRequest,
  PaperUpdateRequest,
  PdfPageRenderResponse,
  PreReviewRequest,
  PreReviewResponse,
  PdfSearchResponse,
  Project,
  ProjectCreateRequest,
  ProjectDeleteResponse,
  ProjectPaperMembership,
  ProjectPaperRemoveResponse,
  ProjectPrismaSummary,
  ProjectUpdateRequest,
  PublicationCheckRequest,
  PublishingOverviewResponse,
  QAAnswerResponse,
  QAAskRequest,
  Relationship,
  RelationshipDirection,
  RelationshipUpdateRequest,
  ResearchGap,
  RewriteParagraphRequest,
  RewriteParagraphResponse,
  Scale,
  ScaleMatrixFilter,
  ScaleMatrixResponse,
  ScaleUpdateRequest,
  ScreeningStatus,
  ScreeningUpdateRequest,
  StyleExtractRequest,
  StyleProfile,
  SubmissionPackageRequest,
  TrackedPublicationResponse,
  UsageQuotaResponse,
  Variable,
  VariableMergeRequest,
  WebCapabilitiesResponse,
} from "@/types/contracts";

export interface GraphFilterParams {
  min_paper_count?: number;
  direction?: RelationshipDirection | null;
  year_from?: number | null;
  year_to?: number | null;
  variable_ids?: string[];
  project_id?: string | null;
}

const DEFAULT_API_BASE_URL = "http://127.0.0.1:8780/api/v1";

export class ApiClientError extends Error {
  readonly status: number;
  readonly error_code: string;
  readonly details: Record<string, unknown>;
  readonly request_id: string | null;

  constructor(status: number, payload: ApiError) {
    super(payload.message);
    this.name = "ApiClientError";
    this.status = status;
    this.error_code = payload.error_code;
    this.details = payload.details ?? {};
    this.request_id = payload.request_id ?? null;
  }
}

export async function resolveApiBaseUrl(): Promise<string> {
  const runtimeUrl =
    typeof window !== "undefined" ? window.__WEB_RUNTIME_CONFIG__?.apiBaseUrl : undefined;
  const envUrl = runtimeUrl || import.meta.env.VITE_API_BASE_URL;
  return (envUrl && envUrl.trim() ? envUrl.trim() : DEFAULT_API_BASE_URL).replace(/\/+$/, "");
}

export async function buildAuthAndByokHeaders(
  initialHeaders?: HeadersInit,
  options?: { includeAuth?: boolean; includeByok?: boolean },
): Promise<Headers> {
  const locale = useWorkspaceStore.getState().locale;
  const headers = new Headers(initialHeaders);
  if (!headers.has("Accept-Language")) {
    headers.set("Accept-Language", locale);
  }
  if (options?.includeByok !== false) {
    const byokHeaders = getByokHeaders();
    for (const [key, val] of Object.entries(byokHeaders)) {
      if (!headers.has(key)) {
        headers.set(key, val);
      }
    }
  }
  if (options?.includeAuth !== false && !headers.has("Authorization")) {
    const token = await getAccessToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
  return headers;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const data = (await response.json()) as Partial<ApiError>;
      if (typeof data.error_code === "string" && typeof data.message === "string") {
        return new ApiClientError(response.status, {
          error_code: data.error_code,
          message: data.message,
          details: data.details ?? {},
          request_id: data.request_id ?? null,
        });
      }
    } catch {
      // Fall through to generic HTTP error
    }
  }
  return new ApiClientError(response.status, {
    error_code: `HTTP_${response.status}`,
    message: response.statusText || translate(useWorkspaceStore.getState().locale, "err.httpGeneric"),
    details: {},
    request_id: null,
  });
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  options?: { includeAuth?: boolean; includeByok?: boolean },
): Promise<T> {
  const baseUrl = await resolveApiBaseUrl();
  const locale = useWorkspaceStore.getState().locale;
  const headers = await buildAuthAndByokHeaders(init?.headers, options);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  } catch (err) {
    throw new ApiClientError(0, {
      error_code: "BACKEND_UNREACHABLE",
      message: translate(locale, "err.backendUnreachable"),
      details: { cause: err instanceof Error ? err.message : String(err), base_url: baseUrl },
      request_id: null,
    });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as T;
}

export function buildMatrixQueryParams(filters: ScaleMatrixFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.search && filters.search.trim()) params.set("search", filters.search.trim());
  if (filters.variable_id) params.set("variable_id", filters.variable_id);
  if (filters.min_alpha !== undefined && filters.min_alpha !== null) {
    params.set("min_alpha", String(filters.min_alpha));
  }
  if (filters.max_alpha !== undefined && filters.max_alpha !== null) {
    params.set("max_alpha", String(filters.max_alpha));
  }
  if (filters.min_sample_size !== undefined && filters.min_sample_size !== null) {
    params.set("min_sample_size", String(filters.min_sample_size));
  }
  if (filters.statistical_method && filters.statistical_method.trim()) {
    params.set("statistical_method", filters.statistical_method.trim());
  }
  if (filters.year_from !== undefined && filters.year_from !== null) {
    params.set("year_from", String(filters.year_from));
  }
  if (filters.year_to !== undefined && filters.year_to !== null) {
    params.set("year_to", String(filters.year_to));
  }
  if (filters.grounding_status) {
    params.set("grounding_status", filters.grounding_status);
  }
  if (filters.project_id) {
    params.set("project_id", filters.project_id);
  }
  if (filters.sort_by) params.set("sort_by", filters.sort_by);
  if (filters.sort_dir) params.set("sort_dir", filters.sort_dir);
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined) params.set("offset", String(filters.offset));
  return params;
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/health", undefined, { includeAuth: false, includeByok: false });
  },

  getCapabilities(): Promise<WebCapabilitiesResponse> {
    return requestJson<WebCapabilitiesResponse>("/system/capabilities", undefined, {
      includeAuth: false,
      includeByok: false,
    });
  },

  getUsage(): Promise<UsageQuotaResponse> {
    return requestJson<UsageQuotaResponse>("/system/usage");
  },

  getConfig(): Promise<ConfigResponse> {
    return requestJson<ConfigResponse>("/config");
  },

  patchConfig(patch: ConfigPatchRequest): Promise<ConfigResponse> {
    return requestJson<ConfigResponse>("/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  },

  testConfigConnection(payload: ConnectionTestRequest = {}): Promise<ConnectionTestResponse> {
    return requestJson<ConnectionTestResponse>("/config/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  ingestFiles(
    files: File[],
    projectId?: string | null,
    allowScanned?: boolean,
  ): Promise<IngestionJob[]> {
    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file, file.name);
    }
    if (projectId) {
      formData.append("project_id", projectId);
    }
    if (allowScanned) {
      formData.append("allow_scanned", "true");
    }
    return requestJson<IngestionJob[]>("/papers/ingest", {
      method: "POST",
      body: formData,
    });
  },

  getJob(job_id: string): Promise<IngestionJob> {
    return requestJson<IngestionJob>(`/jobs/${encodeURIComponent(job_id)}`);
  },

  getPapers(params?: {
    status?: IngestionStatus;
    search?: string;
    project_id?: string | null;
    screening_status?: ScreeningStatus;
    limit?: number;
    offset?: number;
  }): Promise<PaginatedResponse<Paper>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.search && params.search.trim()) qs.set("search", params.search.trim());
    if (params?.project_id) qs.set("project_id", params.project_id);
    if (params?.screening_status) qs.set("screening_status", params.screening_status);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.offset !== undefined) qs.set("offset", String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<PaginatedResponse<Paper>>(`/papers${suffix}`);
  },

  getPaperDetail(paper_id: string): Promise<PaperDetailResponse> {
    return requestJson<PaperDetailResponse>(`/papers/${encodeURIComponent(paper_id)}`);
  },

  updatePaper(paper_id: string, payload: PaperUpdateRequest): Promise<Paper> {
    return requestJson<Paper>(`/papers/${encodeURIComponent(paper_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  enrichPaperMetadata(paper_id: string): Promise<MetadataEnrichResponse> {
    return requestJson<MetadataEnrichResponse>(
      `/papers/${encodeURIComponent(paper_id)}/enrich-metadata`,
      { method: "POST" },
    );
  },

  updateScale(scale_id: string, payload: ScaleUpdateRequest): Promise<Scale> {
    return requestJson<Scale>(`/scales/${encodeURIComponent(scale_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  updateRelationship(
    relationship_id: string,
    payload: RelationshipUpdateRequest,
  ): Promise<Relationship> {
    return requestJson<Relationship>(`/relationships/${encodeURIComponent(relationship_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getPaperPageRender(
    paper_id: string,
    page: number,
    options?: { quote?: string | null; zoom?: number },
  ): Promise<PdfPageRenderResponse> {
    const qs = new URLSearchParams();
    qs.set("page", String(Math.max(1, Math.floor(page))));
    if (options?.quote && options.quote.trim()) {
      qs.set("quote", options.quote.trim());
    }
    if (options?.zoom !== undefined) {
      qs.set("zoom", String(options.zoom));
    }
    return requestJson<PdfPageRenderResponse>(
      `/papers/${encodeURIComponent(paper_id)}/page-render?${qs.toString()}`,
    );
  },

  async downloadPaperPdf(paper_id: string, filename = "paper.pdf"): Promise<void> {
    const baseUrl = await resolveApiBaseUrl();
    const locale = useWorkspaceStore.getState().locale;
    const headers = await buildAuthAndByokHeaders();
    const response = await fetch(`${baseUrl}/papers/${encodeURIComponent(paper_id)}/file`, { headers });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
    void locale;
  },

  deletePaper(paper_id: string): Promise<DeletePaperResponse> {
    return requestJson<DeletePaperResponse>(`/papers/${encodeURIComponent(paper_id)}`, {
      method: "DELETE",
    });
  },

  reprocessPaper(paper_id: string, allowScanned = false): Promise<IngestionJob> {
    const suffix = allowScanned ? "?allow_scanned=true" : "";
    return requestJson<IngestionJob>(`/papers/${encodeURIComponent(paper_id)}/reprocess${suffix}`, {
      method: "POST",
    });
  },

  getScaleMatrix(filters: ScaleMatrixFilter): Promise<ScaleMatrixResponse> {
    const qs = buildMatrixQueryParams(filters).toString();
    return requestJson<ScaleMatrixResponse>(`/matrix/scales${qs ? `?${qs}` : ""}`);
  },

  getMatrixMethods(projectId?: string | null): Promise<MethodCountItem[]> {
    const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
    return requestJson<MethodCountItem[]>(`/matrix/methods${suffix}`);
  },

  async downloadMatrixExport(format: "csv" | "json", filters: ScaleMatrixFilter): Promise<void> {
    const baseUrl = await resolveApiBaseUrl();
    const locale = useWorkspaceStore.getState().locale;
    const params = buildMatrixQueryParams({ ...filters, limit: undefined, offset: undefined });
    params.set("format", format);
    params.set("locale", locale);
    const headers = await buildAuthAndByokHeaders();

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/matrix/export?${params.toString()}`, { headers });
    } catch (err) {
      throw new ApiClientError(0, {
        error_code: "BACKEND_UNREACHABLE",
        message: translate(locale, "err.exportUnreachable"),
        details: { cause: err instanceof Error ? err.message : String(err) },
        request_id: null,
      });
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `scale_matrix.${format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  getGraph(params?: GraphFilterParams): Promise<GraphResponse> {
    const locale = useWorkspaceStore.getState().locale;
    const qs = new URLSearchParams();
    qs.set("locale", locale);
    if (params?.min_paper_count !== undefined && params.min_paper_count > 1) {
      qs.set("min_paper_count", String(params.min_paper_count));
    }
    if (params?.direction) {
      qs.set("direction", params.direction);
    }
    if (params?.year_from !== undefined && params.year_from !== null) {
      qs.set("year_from", String(params.year_from));
    }
    if (params?.year_to !== undefined && params.year_to !== null) {
      qs.set("year_to", String(params.year_to));
    }
    if (params?.variable_ids && params.variable_ids.length > 0) {
      for (const vid of params.variable_ids) {
        qs.append("variable_ids", vid);
      }
    }
    if (params?.project_id) {
      qs.set("project_id", params.project_id);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<GraphResponse>(`/graph${suffix}`);
  },

  getGraphGaps(params?: {
    limit?: number;
    min_gap_score?: number;
    project_id?: string | null;
  }): Promise<ResearchGap[]> {
    const locale = useWorkspaceStore.getState().locale;
    const qs = new URLSearchParams();
    qs.set("locale", locale);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.min_gap_score !== undefined) qs.set("min_gap_score", String(params.min_gap_score));
    if (params?.project_id) qs.set("project_id", params.project_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<ResearchGap[]>(`/graph/gaps${suffix}`);
  },

  getGraphContradictions(
    edge_key?: string,
    projectId?: string | null,
  ): Promise<ContradictionCluster[]> {
    const qs = new URLSearchParams();
    if (edge_key) qs.set("edge_key", edge_key);
    if (projectId) qs.set("project_id", projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<ContradictionCluster[]>(`/graph/contradictions${suffix}`);
  },

  mergeVariables(payload: VariableMergeRequest): Promise<Variable> {
    return requestJson<Variable>("/variables/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getDrafts(projectId?: string | null): Promise<Draft[]> {
    const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
    return requestJson<Draft[]>(`/drafts${suffix}`);
  },

  createDraft(payload: DraftCreateRequest): Promise<Draft> {
    return requestJson<Draft>("/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getDraft(draft_id: string): Promise<Draft> {
    return requestJson<Draft>(`/drafts/${encodeURIComponent(draft_id)}`);
  },

  updateDraft(draft_id: string, payload: DraftUpdateRequest): Promise<Draft> {
    return requestJson<Draft>(`/drafts/${encodeURIComponent(draft_id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteDraft(draft_id: string): Promise<DeleteDraftResponse> {
    return requestJson<DeleteDraftResponse>(`/drafts/${encodeURIComponent(draft_id)}`, {
      method: "DELETE",
    });
  },

  getDraftAudits(draft_id: string): Promise<AuditResult[]> {
    return requestJson<AuditResult[]>(`/drafts/${encodeURIComponent(draft_id)}/audits`);
  },

  auditDraftParagraph(draft_id: string, payload: AuditParagraphRequest): Promise<AuditResult> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<AuditResult>(`/drafts/${encodeURIComponent(draft_id)}/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },

  dismissAuditFinding(finding_id: string, is_dismissed: boolean): Promise<AuditFinding> {
    return requestJson<AuditFinding>(`/audit-findings/${encodeURIComponent(finding_id)}/dismiss`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_dismissed }),
    });
  },

  getStyleProfiles(): Promise<StyleProfile[]> {
    return requestJson<StyleProfile[]>("/style-profiles");
  },

  extractStyleProfile(payload: StyleExtractRequest): Promise<StyleProfile> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<StyleProfile>("/style-profiles/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, file_paths: [], locale }),
    });
  },

  extractStyleProfileFiles(
    name: string,
    rawText: string,
    files: File[],
    setActive = true,
  ): Promise<StyleProfile> {
    const locale = useWorkspaceStore.getState().locale;
    const form = new FormData();
    form.append("name", name);
    if (rawText.trim()) {
      form.append("raw_text", rawText.trim());
    }
    form.append("set_active", setActive ? "true" : "false");
    form.append("locale", locale);
    for (const file of files) {
      form.append("files", file, file.name);
    }
    return requestJson<StyleProfile>("/style-profiles/extract", {
      method: "POST",
      body: form,
    });
  },

  activateStyleProfile(profile_id: string): Promise<StyleProfile> {
    return requestJson<StyleProfile>(`/style-profiles/${encodeURIComponent(profile_id)}/activate`, {
      method: "PATCH",
    });
  },

  searchCitations(query: string, limit = 10): Promise<CitationSuggestion[]> {
    const qs = new URLSearchParams();
    if (query.trim()) qs.set("q", query.trim());
    qs.set("limit", String(limit));
    return requestJson<CitationSuggestion[]>(`/citations/search?${qs.toString()}`);
  },

  async downloadCitationExport(format: "bibtex" | "ris", paperIds?: string[]): Promise<void> {
    const baseUrl = await resolveApiBaseUrl();
    const locale = useWorkspaceStore.getState().locale;
    const params = new URLSearchParams();
    params.set("format", format);
    if (paperIds) {
      for (const id of paperIds) params.append("paper_ids", id);
    }
    const headers = await buildAuthAndByokHeaders();

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/citations/export?${params.toString()}`, { headers });
    } catch (err) {
      throw new ApiClientError(0, {
        error_code: "BACKEND_UNREACHABLE",
        message: translate(locale, "err.exportUnreachable"),
        details: { cause: err instanceof Error ? err.message : String(err) },
        request_id: null,
      });
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = format === "ris" ? "references.ris" : "references.bib";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  importCitations(
    file: File,
    options?: { project_id?: string | null },
  ): Promise<CitationImportResult> {
    const formData = new FormData();
    formData.append("file", file, file.name);
    if (options?.project_id) {
      formData.append("project_id", options.project_id);
    }
    return requestJson<CitationImportResult>("/citations/import", {
      method: "POST",
      body: formData,
    });
  },

  getReferences(): Promise<ExternalReference[]> {
    return requestJson<ExternalReference[]>("/references");
  },

  deleteReference(reference_id: string): Promise<DeleteReferenceResponse> {
    return requestJson<DeleteReferenceResponse>(`/references/${encodeURIComponent(reference_id)}`, {
      method: "DELETE",
    });
  },

  generateBibliography(draft_id: string, citation_style?: string | null): Promise<BibliographyResponse> {
    return requestJson<BibliographyResponse>(`/drafts/${encodeURIComponent(draft_id)}/bibliography`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ citation_style: citation_style ?? null }),
    });
  },

  getProjects(): Promise<Project[]> {
    return requestJson<Project[]>("/projects");
  },

  createProject(payload: ProjectCreateRequest): Promise<Project> {
    return requestJson<Project>("/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  updateProject(project_id: string, payload: ProjectUpdateRequest): Promise<Project> {
    return requestJson<Project>(`/projects/${encodeURIComponent(project_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteProject(project_id: string): Promise<ProjectDeleteResponse> {
    return requestJson<ProjectDeleteResponse>(`/projects/${encodeURIComponent(project_id)}`, {
      method: "DELETE",
    });
  },

  addPaperToProject(project_id: string, paper_id: string): Promise<ProjectPaperMembership> {
    return requestJson<ProjectPaperMembership>(
      `/projects/${encodeURIComponent(project_id)}/papers/${encodeURIComponent(paper_id)}`,
      { method: "POST" },
    );
  },

  removePaperFromProject(project_id: string, paper_id: string): Promise<ProjectPaperRemoveResponse> {
    return requestJson<ProjectPaperRemoveResponse>(
      `/projects/${encodeURIComponent(project_id)}/papers/${encodeURIComponent(paper_id)}`,
      { method: "DELETE" },
    );
  },

  updatePaperScreening(
    project_id: string,
    paper_id: string,
    payload: ScreeningUpdateRequest,
  ): Promise<ProjectPaperMembership> {
    return requestJson<ProjectPaperMembership>(
      `/projects/${encodeURIComponent(project_id)}/papers/${encodeURIComponent(paper_id)}/screening`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  },

  getProjectPrisma(project_id: string): Promise<ProjectPrismaSummary> {
    return requestJson<ProjectPrismaSummary>(
      `/projects/${encodeURIComponent(project_id)}/prisma`,
    );
  },

  lookupDoiReference(doi: string): Promise<DoiLookupResponse> {
    return requestJson<DoiLookupResponse>("/references/lookup-doi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ doi }),
    });
  },

  askLiteraturePool(payload: QAAskRequest): Promise<QAAnswerResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<QAAnswerResponse>("/qa/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },

  rewriteDraftParagraph(
    draft_id: string,
    payload: RewriteParagraphRequest,
  ): Promise<RewriteParagraphResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<RewriteParagraphResponse>(
      `/drafts/${encodeURIComponent(draft_id)}/rewrite`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, locale }),
      },
    );
  },

  proposeGapHypotheses(payload: GapProposalRequest): Promise<GapProposalResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<GapProposalResponse>("/graph/gaps/propose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },

  getNeuralMap(params?: {
    project_id?: string | null;
    include_claims?: boolean;
    semantic_threshold?: number;
    max_papers?: number;
  }): Promise<NeuralMapResponse> {
    const locale = useWorkspaceStore.getState().locale;
    const qs = new URLSearchParams();
    qs.set("locale", locale);
    if (params?.project_id) qs.set("project_id", params.project_id);
    if (params?.include_claims !== undefined) {
      qs.set("include_claims", String(params.include_claims));
    }
    if (params?.semantic_threshold !== undefined) {
      qs.set("semantic_threshold", String(params.semantic_threshold));
    }
    if (params?.max_papers !== undefined) {
      qs.set("max_papers", String(params.max_papers));
    }
    return requestJson<NeuralMapResponse>(`/graph/neural-map?${qs.toString()}`);
  },

  getEdgeMetaAnalysis(
    edge_key: string,
    project_id?: string | null,
  ): Promise<EdgeMetaAnalysisResponse> {
    const qs = new URLSearchParams();
    qs.set("edge_key", edge_key);
    if (project_id) qs.set("project_id", project_id);
    return requestJson<EdgeMetaAnalysisResponse>(`/graph/meta-analysis?${qs.toString()}`);
  },

  getOverviewAnalytics(project_id?: string | null): Promise<OverviewAnalyticsResponse> {
    const locale = useWorkspaceStore.getState().locale;
    const qs = new URLSearchParams();
    qs.set("locale", locale);
    if (project_id) qs.set("project_id", project_id);
    return requestJson<OverviewAnalyticsResponse>(`/analytics/overview?${qs.toString()}`);
  },

  async downloadDraftExport(
    draft_id: string,
    format: DraftExportFormat,
    style: CitationStyle = "apa7",
  ): Promise<void> {
    const baseUrl = await resolveApiBaseUrl();
    const locale = useWorkspaceStore.getState().locale;
    const qs = new URLSearchParams();
    qs.set("format", format);
    qs.set("style", style);
    const headers = await buildAuthAndByokHeaders();

    let response: Response;
    try {
      response = await fetch(
        `${baseUrl}/drafts/${encodeURIComponent(draft_id)}/export?${qs.toString()}`,
        { headers },
      );
    } catch (err) {
      throw new ApiClientError(0, {
        error_code: "BACKEND_UNREACHABLE",
        message: translate(locale, "err.exportUnreachable"),
        details: { cause: err instanceof Error ? err.message : String(err) },
        request_id: null,
      });
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const blob = await response.blob();
    const ext = format === "docx" ? "docx" : format === "latex" ? "tex" : "zip";
    const filename =
      format === "latex_zip" ? `manuscript_${style}_latex.zip` : `manuscript_${style}.${ext}`;
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  searchPaperPdf(paper_id: string, q: string): Promise<PdfSearchResponse> {
    const qs = new URLSearchParams();
    qs.set("q", q);
    return requestJson<PdfSearchResponse>(
      `/papers/${encodeURIComponent(paper_id)}/search?${qs.toString()}`,
    );
  },

  getPaperNotes(paper_id: string, page_number?: number): Promise<PaperNote[]> {
    const qs = new URLSearchParams();
    if (page_number !== undefined) qs.set("page_number", String(page_number));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<PaperNote[]>(`/papers/${encodeURIComponent(paper_id)}/notes${suffix}`);
  },

  createPaperNote(paper_id: string, body: PaperNoteCreateRequest): Promise<PaperNote> {
    return requestJson<PaperNote>(`/papers/${encodeURIComponent(paper_id)}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  },

  updatePaperNote(note_id: string, body: PaperNoteUpdateRequest): Promise<PaperNote> {
    return requestJson<PaperNote>(`/notes/${encodeURIComponent(note_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  },

  deletePaperNote(note_id: string): Promise<PaperNoteDeleteResponse> {
    return requestJson<PaperNoteDeleteResponse>(`/notes/${encodeURIComponent(note_id)}`, {
      method: "DELETE",
    });
  },

  seedDemoWorkspace(): Promise<DemoSeedResponse> {
    const locale = useWorkspaceStore.getState().locale;
    return requestJson<DemoSeedResponse>(`/system/seed-demo?locale=${locale}`, {
      method: "POST",
    });
  },

  // --- Publishing Hub ---

  getPublishingOverview(): Promise<PublishingOverviewResponse> {
    const locale = useWorkspaceStore.getState().locale;
    return requestJson<PublishingOverviewResponse>(`/publishing/overview?locale=${locale}`);
  },

  saveAcademicProfile(payload: AcademicProfilePayload): Promise<AcademicProfileResponse> {
    return requestJson<AcademicProfileResponse>("/publishing/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  syncAcademicProfile(payload: AcademicSyncRequest): Promise<AcademicSyncResponse> {
    const locale = useWorkspaceStore.getState().locale;
    return requestJson<AcademicSyncResponse>(`/publishing/sync?locale=${locale}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  checkPublicationStatus(payload: PublicationCheckRequest): Promise<TrackedPublicationResponse> {
    const locale = useWorkspaceStore.getState().locale;
    return requestJson<TrackedPublicationResponse>(`/publishing/check?locale=${locale}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteTrackedPublication(trackedId: string): Promise<{ deleted: boolean; id: string }> {
    return requestJson<{ deleted: boolean; id: string }>(
      `/publishing/tracked/${encodeURIComponent(trackedId)}`,
      { method: "DELETE" },
    );
  },

  depositToZenodo(payload: {
    token: string;
    title: string;
    description: string;
    authors: string;
    keywords: string;
    license_id: string;
    upload_type: string;
    publication_type: string;
    sandbox: boolean;
    publish_immediately: boolean;
    paper_id?: string | null;
    draft_id?: string | null;
    file?: File | null;
  }): Promise<DepositRecordResponse> {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("description", payload.description);
    fd.append("authors", payload.authors);
    fd.append("keywords", payload.keywords);
    fd.append("license_id", payload.license_id);
    fd.append("upload_type", payload.upload_type);
    fd.append("publication_type", payload.publication_type);
    fd.append("sandbox", String(payload.sandbox));
    fd.append("publish_immediately", String(payload.publish_immediately));
    if (payload.paper_id) fd.append("paper_id", payload.paper_id);
    if (payload.draft_id) fd.append("draft_id", payload.draft_id);
    if (payload.file) fd.append("file", payload.file);
    return requestJson<DepositRecordResponse>("/publishing/deposit/zenodo", {
      method: "POST",
      headers: { "X-Zenodo-Token": payload.token },
      body: fd,
    });
  },

  depositToOsf(payload: {
    token: string;
    title: string;
    description: string;
    public: boolean;
    paper_id?: string | null;
    draft_id?: string | null;
    file?: File | null;
  }): Promise<DepositRecordResponse> {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("description", payload.description);
    fd.append("public", String(payload.public));
    if (payload.paper_id) fd.append("paper_id", payload.paper_id);
    if (payload.draft_id) fd.append("draft_id", payload.draft_id);
    if (payload.file) fd.append("file", payload.file);
    return requestJson<DepositRecordResponse>("/publishing/deposit/osf", {
      method: "POST",
      headers: { "X-OSF-Token": payload.token },
      body: fd,
    });
  },

  pushWorkToOrcid(token: string, payload: OrcidPushRequest): Promise<DepositRecordResponse> {
    return requestJson<DepositRecordResponse>("/publishing/deposit/orcid", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ORCID-Token": token,
      },
      body: JSON.stringify(payload),
    });
  },

  async downloadSubmissionPackage(payload: SubmissionPackageRequest): Promise<void> {
    const baseUrl = await resolveApiBaseUrl();
    const headers = await buildAuthAndByokHeaders({ "Content-Type": "application/json" });
    const response = await fetch(`${baseUrl}/publishing/package`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${payload.target}_submission_package.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  },

  // --- Academic Research Autopilot (Phases 1–4) ---

  harvestLiterature(payload: AutopilotHarvestRequest): Promise<AutopilotHarvestResponse> {
    return requestJson<AutopilotHarvestResponse>("/autopilot/harvest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  importHarvestedPapers(payload: AutopilotImportRequest): Promise<AutopilotImportResponse> {
    return requestJson<AutopilotImportResponse>("/autopilot/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  synthesizeProject(payload: AutopilotSynthesizeRequest): Promise<AutopilotSynthesisResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<AutopilotSynthesisResponse>("/autopilot/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },

  generateImradDraft(payload: AutopilotDraftRequest): Promise<AutopilotDraftResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<AutopilotDraftResponse>("/autopilot/generate-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },

  matchJournals(payload: JournalMatchRequest): Promise<JournalMatchResponse> {
    return requestJson<JournalMatchResponse>("/autopilot/match-journals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  runPreSubmissionReview(payload: PreReviewRequest): Promise<PreReviewResponse> {
    const locale = payload.locale ?? useWorkspaceStore.getState().locale;
    return requestJson<PreReviewResponse>("/autopilot/pre-review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    });
  },
};
