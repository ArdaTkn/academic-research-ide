export type IngestionStatus =
  | "pending"
  | "processing"
  | "completed"
  | "partial"
  | "failed";

export type VariableRole =
  | "independent"
  | "dependent"
  | "mediator"
  | "moderator"
  | "control"
  | "outcome";

export type RelationshipDirection =
  | "positive"
  | "negative"
  | "insignificant"
  | "mixed"
  | "curvilinear";

export type ClaimType =
  | "main_finding"
  | "hypothesis"
  | "limitation"
  | "theoretical"
  | "methodological";

export type AuditOverallStatus =
  | "supported"
  | "warning"
  | "contradicted"
  | "unsupported";

export type AuditFindingType =
  | "unsupported_claim"
  | "contradiction"
  | "supporting_evidence"
  | "style_deviation"
  | "missing_citation";

export type Severity = "info" | "warning" | "error";

export type GroundingStatus = "verified" | "partial" | "unverified";

export type ScreeningStatus = "unscreened" | "included" | "excluded" | "maybe";

export type JobStatus =
  | "queued"
  | "extracting_text"
  | "parsing_llm"
  | "indexing_vectors"
  | "completed"
  | "failed";

export interface PaperCreate {
  file_path: string;
}

export interface Paper {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  doi: string | null;
  citation_key: string | null;
  abstract: string | null;
  language: string;
  file_path: string;
  file_hash_sha256: string;
  page_count: number;
  sample_size: number | null;
  sample_population: string | null;
  sampling_method: string | null;
  study_context: string | null;
  statistical_methods: string[];
  research_design: string | null;
  ingestion_status: IngestionStatus;
  ingestion_error: string | null;
  screening_status?: ScreeningStatus | null;
  screening_note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Claim {
  id: string;
  paper_id: string;
  claim_text: string;
  claim_type: ClaimType;
  page_number: number;
  section_name: string | null;
  quote_snippet: string | null;
  confidence_score: number;
  grounding_status?: GroundingStatus;
  grounding_score?: number | null;
  grounding_note?: string | null;
  created_at: string;
}

export interface Variable {
  id: string;
  canonical_name: string;
  normalized_key: string;
  display_label: string;
  aliases: string[];
  definition: string | null;
  domain_tag: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaperVariable {
  id: string;
  paper_id: string;
  variable_id: string;
  role: VariableRole;
  local_name: string;
  page_number: number | null;
}

export interface Relationship {
  id: string;
  paper_id: string;
  source_variable_id: string;
  target_variable_id: string;
  source_role: VariableRole | null;
  target_role: VariableRole | null;
  direction: RelationshipDirection;
  effect_size: number | null;
  effect_metric: string | null;
  p_value: string | null;
  statistical_method: string | null;
  mediator_variable_id: string | null;
  moderator_variable_id: string | null;
  sample_subgroup: string | null;
  page_number: number;
  quote_snippet: string | null;
  confidence_score: number;
  grounding_status?: GroundingStatus;
  grounding_score?: number | null;
  grounding_note?: string | null;
  created_at: string;
}

export interface Scale {
  id: string;
  paper_id: string;
  variable_id: string | null;
  name: string;
  original_authors: string | null;
  original_year: number | null;
  item_count: number | null;
  cronbach_alpha: number | null;
  composite_reliability: number | null;
  ave: number | null;
  response_format: string | null;
  language: string | null;
  sample_size_override: number | null;
  adaptation_notes: string | null;
  quote_snippet?: string | null;
  page_number: number;
  grounding_status?: GroundingStatus;
  grounding_score?: number | null;
  grounding_note?: string | null;
  created_at: string;
}

export interface StyleProfile {
  id: string;
  name: string;
  source_files: string[];
  tone: string;
  avg_sentence_length: number;
  passive_voice_ratio: number;
  hedging_phrases: string[];
  transition_phrases: string[];
  citation_style: string;
  lexical_preferences: Record<string, unknown>;
  system_prompt_summary: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Draft {
  id: string;
  title: string;
  content_markdown: string;
  style_profile_id: string | null;
  project_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditFinding {
  id: string;
  audit_result_id: string;
  finding_type: AuditFindingType;
  severity: Severity;
  excerpt: string;
  explanation: string;
  suggestion: string | null;
  related_paper_id: string | null;
  related_claim_id: string | null;
  related_relationship_id: string | null;
  page_number: number | null;
  quote_snippet: string | null;
  is_dismissed: boolean;
  created_at: string;
}

export interface AuditResult {
  id: string;
  draft_id: string;
  paragraph_index: number;
  paragraph_hash: string;
  paragraph_text: string;
  overall_status: AuditOverallStatus;
  style_alignment_score: number;
  evidence_coverage_score: number;
  summary: string;
  model_used: string;
  findings: AuditFinding[];
  created_at: string;
}

export interface IngestionJob {
  id: string;
  paper_id: string | null;
  file_path: string;
  status: JobStatus;
  progress_percent: number;
  current_stage_message: string | null;
  error_detail: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface GraphNode {
  variable_id: string;
  canonical_name: string;
  display_label: string;
  domain_tag: string | null;
  paper_count: number;
  roles_seen: VariableRole[];
  degree_centrality: number;
}

export interface GraphEdge {
  edge_key: string;
  source_variable_id: string;
  target_variable_id: string;
  total_studies: number;
  positive_count: number;
  negative_count: number;
  insignificant_count: number;
  mixed_count: number;
  curvilinear_count: number;
  dominant_direction: RelationshipDirection;
  has_contradiction: boolean;
  relationship_ids: string[];
}

export interface ResearchGap {
  source_variable_id: string;
  source_label: string;
  target_variable_id: string;
  target_label: string;
  co_occurrence_neighbors: number;
  direct_study_count: number;
  gap_score: number;
  rationale: string;
}

export interface ContradictionPaperSide {
  paper_id: string;
  paper_title: string;
  authors: string[];
  year: number | null;
  sample_size: number | null;
  statistical_method: string | null;
  relationship_id: string;
  direction: RelationshipDirection;
  effect_size: number | null;
  effect_metric: string | null;
  p_value: string | null;
  page_number: number;
  quote_snippet: string | null;
  grounding_status?: GroundingStatus;
  grounding_score?: number | null;
  grounding_note?: string | null;
}

export interface ContradictionCluster {
  edge_key: string;
  source_variable_id: string;
  source_label: string;
  target_variable_id: string;
  target_label: string;
  contradiction_score: number;
  opposing_sides: ContradictionPaperSide[];
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  gaps: ResearchGap[];
  contradictions: ContradictionCluster[];
}

export interface ScaleMatrixRow {
  scale_id: string;
  paper_id: string;
  paper_title: string;
  authors: string[];
  year: number | null;
  variable_id: string | null;
  variable_label: string | null;
  scale_name: string;
  original_authors: string | null;
  original_year: number | null;
  item_count: number | null;
  cronbach_alpha: number | null;
  composite_reliability: number | null;
  ave: number | null;
  response_format: string | null;
  sample_size: number | null;
  sample_population: string | null;
  statistical_methods: string[];
  research_design: string | null;
  quote_snippet?: string | null;
  page_number: number;
  grounding_status?: GroundingStatus;
  grounding_score?: number | null;
  grounding_note?: string | null;
}

export interface ScaleMatrixFilter {
  search?: string | null;
  variable_id?: string | null;
  min_alpha?: number | null;
  max_alpha?: number | null;
  min_sample_size?: number | null;
  statistical_method?: string | null;
  year_from?: number | null;
  year_to?: number | null;
  grounding_status?: GroundingStatus | null;
  project_id?: string | null;
  include_excluded?: boolean;
  sort_by?: string;
  sort_dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface ScaleMatrixResponse {
  items: ScaleMatrixRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface AuditParagraphRequest {
  paragraph_index: number;
  paragraph_text: string;
  style_profile_id?: string | null;
  force_refresh?: boolean;
  mode?: "fast" | "deep";
  locale?: UiLocale | null;
}

export interface StyleExtractRequest {
  name: string;
  file_paths?: string[];
  raw_texts?: string[];
  set_active?: boolean;
  locale?: UiLocale | null;
}

export interface ApiError {
  error_code: string;
  message: string;
  details: Record<string, unknown>;
  request_id: string | null;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface HealthResponse {
  status: string;
  version: string;
  db_ok: boolean;
  vector_ok: boolean;
  runtime_mode: "web";
}

export type UiLocale = "en" | "tr";
export type AiMode = "ai" | "library_only";
export type CloudProviderId = "openai" | "gemini" | "groq" | "openrouter";

export interface CloudProviderInfo {
  id: CloudProviderId;
  label: string;
  base_url: string;
  default_model: string;
}

export interface WebCapabilitiesResponse {
  runtime_mode: "web";
  supports_local_ai: boolean;
  supports_watch_folder: boolean;
  supports_local_paths: boolean;
  supports_native_backup: boolean;
  supports_desktop_updater: boolean;
  auth_mode: "supabase" | "dev";
  allowed_providers: CloudProviderInfo[];
}

export interface UsageQuotaResponse {
  paper_count: number;
  max_papers: number;
  storage_used_bytes: number;
  max_storage_bytes: number;
  max_pdf_upload_bytes: number;
}

export interface ConfigResponse {
  llm_provider: string;
  llm_model: string;
  llm_base_url: string;
  embedding_provider: string;
  embedding_dim: number;
  ui_locale: UiLocale;
  ai_mode: AiMode;
  onboarding_completed: boolean;
}

export interface ConfigPatchRequest {
  llm_provider?: string | null;
  llm_model?: string | null;
  embedding_provider?: string | null;
  ui_locale?: UiLocale | null;
  ai_mode?: AiMode | null;
  onboarding_completed?: boolean | null;
}

export interface ConnectionTestRequest {
  llm_provider?: string | null;
  llm_model?: string | null;
  llm_api_key?: string | null;
}

export interface ConnectionTestResponse {
  ok: boolean;
  provider: string;
  base_url: string;
  latency_ms: number;
  available_models: string[];
  model_found: boolean | null;
  message: string;
}

export interface PaperDetailResponse {
  paper: Paper;
  variables: PaperVariable[];
  relationships: Relationship[];
  scales: Scale[];
  claims: Claim[];
}

export interface DeletePaperResponse {
  deleted: boolean;
  paper_id: string;
}

export interface VariableMergeRequest {
  source_variable_ids: string[];
  target_variable_id: string;
}

export interface MethodCountItem {
  method: string;
  count: number;
}

export interface DraftCreateRequest {
  title: string;
  content_markdown?: string;
  style_profile_id?: string | null;
  project_id?: string | null;
}

export interface DraftUpdateRequest {
  title?: string | null;
  content_markdown?: string | null;
  style_profile_id?: string | null;
  project_id?: string | null;
}

export interface DeleteDraftResponse {
  deleted: boolean;
  draft_id: string;
}

export interface DismissFindingRequest {
  is_dismissed: boolean;
}

export interface ExternalReference {
  id: string;
  citation_key: string;
  entry_type: string;
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  doi: string | null;
  url: string | null;
  source_format: "bibtex" | "ris" | "manual";
  raw_entry: string | null;
  matched_paper_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CitationSuggestion {
  paper_id: string | null;
  external_reference_id: string | null;
  source: "paper" | "external_reference";
  citation_key: string;
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  doi: string | null;
  inline_label: string;
}

export interface CitationImportItem {
  citation_key: string;
  title: string;
  status: "imported" | "matched" | "skipped";
  matched_paper_id: string | null;
}

export interface CitationImportResult {
  total_entries: number;
  imported: number;
  matched: number;
  skipped: number;
  linked_pdf_paths_found?: number;
  linked_pdfs_enqueued?: number;
  items: CitationImportItem[];
}

export interface BibliographyEntry {
  citation_key: string;
  formatted_reference: string;
  source: "paper" | "external_reference";
  paper_id: string | null;
  external_reference_id: string | null;
}

export interface BibliographyResponse {
  draft_id: string;
  citation_style: string;
  entries: BibliographyEntry[];
  unresolved_keys: string[];
}

export interface DeleteReferenceResponse {
  deleted: boolean;
  reference_id: string;
}

export interface PdfHighlightBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPageRenderResponse {
  paper_id: string;
  paper_title: string;
  page_number: number;
  page_count: number;
  width: number;
  height: number;
  image_data_url: string;
  page_text: string;
  quote_query: string | null;
  match_found: boolean;
  highlights: PdfHighlightBox[];
}

// --- Faz 9: Projects, PRISMA, Inline Editing & DOI/OpenAlex ---

export interface Project {
  id: string;
  name: string;
  description: string | null;
  color: string;
  paper_count: number;
  included_count: number;
  excluded_count: number;
  maybe_count: number;
  unscreened_count: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectCreateRequest {
  name: string;
  description?: string | null;
  color?: string;
}

export interface ProjectUpdateRequest {
  name?: string | null;
  description?: string | null;
  color?: string | null;
}

export interface ProjectDeleteResponse {
  deleted: boolean;
  project_id: string;
}

export interface ProjectPaperMembership {
  project_id: string;
  paper_id: string;
  screening_status: ScreeningStatus;
  screening_note: string | null;
  added_at: string;
  updated_at: string;
}

export interface ProjectPaperRemoveResponse {
  removed: boolean;
  project_id: string;
  paper_id: string;
}

export interface ScreeningUpdateRequest {
  screening_status: ScreeningStatus;
  screening_note?: string | null;
}

export interface PrismaExclusionReason {
  reason: string;
  count: number;
}

export interface ProjectPrismaSummary {
  project_id: string;
  project_name: string;
  identified: number;
  screened: number;
  unscreened: number;
  included: number;
  excluded: number;
  maybe: number;
  exclusion_reasons: PrismaExclusionReason[];
}

export interface PaperUpdateRequest {
  title?: string | null;
  authors?: string[] | null;
  year?: number | null;
  journal?: string | null;
  doi?: string | null;
  abstract?: string | null;
  sample_size?: number | null;
  sample_population?: string | null;
  sampling_method?: string | null;
  study_context?: string | null;
  statistical_methods?: string[] | null;
  research_design?: string | null;
}

export interface ScaleUpdateRequest {
  name?: string | null;
  original_authors?: string | null;
  original_year?: number | null;
  item_count?: number | null;
  cronbach_alpha?: number | null;
  composite_reliability?: number | null;
  ave?: number | null;
  response_format?: string | null;
  language?: string | null;
  adaptation_notes?: string | null;
  mark_verified?: boolean;
}

export interface RelationshipUpdateRequest {
  direction?: RelationshipDirection | null;
  effect_size?: number | null;
  effect_metric?: string | null;
  p_value?: string | null;
  statistical_method?: string | null;
  sample_subgroup?: string | null;
  mark_verified?: boolean;
}

export interface MetadataEnrichResponse {
  paper: Paper;
  source: "crossref" | "openalex" | "none";
  updated_fields: string[];
  citation_count: number | null;
  open_access_url: string | null;
  message: string;
}

export interface DoiLookupResponse {
  reference: ExternalReference;
  source: "crossref" | "openalex";
  citation_count: number | null;
  open_access_url: string | null;
  already_existed: boolean;
}

// --- Faz 10: Grounded Q&A, Deep Critic & Style Rewrite, Gap Proposal ---

export interface ChatHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface QAAskRequest {
  question: string;
  project_id?: string | null;
  use_llm?: boolean;
  max_sources?: number;
  history?: ChatHistoryTurn[];
  locale?: UiLocale | null;
}

export interface QACitation {
  citation_index: number;
  paper_id: string;
  paper_title: string;
  authors: string[];
  year: number | null;
  citation_key: string | null;
  page_number: number;
  quote_snippet: string;
  source_type: "claim" | "relationship" | "scale" | "chunk";
  grounding_status: GroundingStatus;
  relevance_score: number;
}

export interface QAAnswerResponse {
  question: string;
  answer_markdown: string;
  citations: QACitation[];
  mode_used: "llm" | "extractive" | "extractive_fallback";
  model_used: string;
  project_id: string | null;
}

export type RewriteGoal = "style_match" | "academic_tone" | "hedging" | "concise";

export interface RewriteParagraphRequest {
  paragraph_text: string;
  style_profile_id?: string | null;
  goal?: RewriteGoal;
  use_llm?: boolean;
  locale?: UiLocale | null;
}

export interface RewriteParagraphResponse {
  draft_id: string;
  original_text: string;
  rewritten_text: string;
  rationale: string;
  changes_summary: string[];
  style_examples_used: string[];
  mode_used: "llm" | "rule_fallback";
  model_used: string;
}

export interface GapProposalRequest {
  source_variable_id: string;
  target_variable_id: string;
  project_id?: string | null;
  use_llm?: boolean;
  locale?: UiLocale | null;
}

export interface RecommendedScaleItem {
  scale_id: string;
  scale_name: string;
  variable_label: string;
  paper_id: string;
  paper_title: string;
  citation_key: string | null;
  cronbach_alpha: number | null;
  item_count: number | null;
  page_number: number;
}

export interface ProposedHypothesis {
  code: string;
  statement: string;
  rationale: string;
  mediator_or_moderator: string | null;
}

export interface GapProposalResponse {
  source_variable_id: string;
  source_label: string;
  target_variable_id: string;
  target_label: string;
  research_questions: string[];
  hypotheses: ProposedHypothesis[];
  bridging_variables: string[];
  recommended_scales: RecommendedScaleItem[];
  suggested_methodology: string;
  mode_used: "llm" | "deterministic";
  model_used: string;
}

// --- Faz 11: Neural Map, Forest Plot Meta-Analysis & Overview Dashboard ---

export type NeuralNodeKind = "concept" | "paper" | "claim";
export type NeuralSynapseKind = "causal" | "mentions" | "supports_claim" | "semantic_bridge";

export interface NeuralNode {
  id: string;
  kind: NeuralNodeKind;
  label: string;
  subtitle: string | null;
  weight: number;
  paper_id: string | null;
  variable_id: string | null;
  page_number: number | null;
  year: number | null;
  grounding_status: GroundingStatus | null;
  quote_snippet: string | null;
}

export interface NeuralSynapse {
  id: string;
  source: string;
  target: string;
  kind: NeuralSynapseKind;
  weight: number;
  direction: RelationshipDirection | null;
  has_contradiction: boolean;
  label: string | null;
}

export interface NeuralMapStats {
  concept_count: number;
  paper_count: number;
  claim_count: number;
  synapse_count: number;
  semantic_bridges: number;
}

export interface NeuralMapResponse {
  nodes: NeuralNode[];
  synapses: NeuralSynapse[];
  stats: NeuralMapStats;
}

export interface ForestStudyEffect {
  relationship_id: string;
  paper_id: string;
  paper_title: string;
  authors: string[];
  year: number | null;
  sample_size: number | null;
  effect_size: number;
  effect_metric: string | null;
  direction: RelationshipDirection;
  standard_error: number;
  ci_low: number;
  ci_high: number;
  weight_pct: number;
  estimated_se: boolean;
  page_number: number;
}

export interface EdgeMetaAnalysisResponse {
  edge_key: string;
  source_label: string;
  target_label: string;
  study_count: number;
  total_sample_size: number;
  pooled_effect: number | null;
  ci_low: number | null;
  ci_high: number | null;
  heterogeneity_q: number | null;
  heterogeneity_i2: number | null;
  metrics_seen: string[];
  mixed_metrics_warning: boolean;
  studies: ForestStudyEffect[];
}

export interface YearCountItem {
  year: number;
  count: number;
}

export interface TopVariableItem {
  variable_id: string;
  display_label: string;
  paper_count: number;
}

export interface OverviewAnalyticsResponse {
  project_id: string | null;
  total_papers: number;
  completed_papers: number;
  total_variables: number;
  total_relationships: number;
  total_scales: number;
  total_claims: number;
  total_drafts: number;
  grounding_verified_pct: number;
  grounding_partial_pct: number;
  grounding_unverified_pct: number;
  contradiction_count: number;
  gap_count: number;
  papers_by_year: YearCountItem[];
  top_methods: MethodCountItem[];
  top_variables: TopVariableItem[];
  top_gaps: ResearchGap[];
  prisma_summary: ProjectPrismaSummary | null;
}

// --- Faz 12: Multi-Style Citations, Publication Export, PDF Search/Notes & Watch Folder ---

export type CitationStyle = "apa7" | "ieee" | "chicago" | "mla" | "vancouver";
export type DraftExportFormat = "docx" | "latex" | "latex_zip";
export type NoteColor = "amber" | "sage" | "sky" | "rose";

export interface PaperNote {
  id: string;
  paper_id: string;
  page_number: number;
  quote_text: string | null;
  note_text: string;
  color: NoteColor;
  created_at: string;
  updated_at: string;
}

export interface PaperNoteCreateRequest {
  page_number: number;
  note_text: string;
  quote_text?: string | null;
  color?: NoteColor;
}

export interface PaperNoteUpdateRequest {
  note_text?: string | null;
  quote_text?: string | null;
  color?: NoteColor | null;
  page_number?: number | null;
}

export interface PaperNoteDeleteResponse {
  deleted: boolean;
  note_id: string;
}

export interface PdfSearchMatch {
  page_number: number;
  snippet: string;
  match_count: number;
  highlights: PdfHighlightBox[];
}

export interface PdfSearchResponse {
  paper_id: string;
  query: string;
  total_matches: number;
  matches: PdfSearchMatch[];
}

export interface DemoSeedResponse {
  project_id: string;
  project_name: string;
  papers_created: number;
  draft_id: string | null;
  already_existed: boolean;
}

export type PublicationStatus = "published_journal" | "preprint" | "repository" | "unknown";
export type DepositPlatform = "zenodo" | "zenodo_sandbox" | "osf" | "orcid";
export type DepositStatus = "draft" | "published" | "failed";
export type SubmissionPackageTarget = "arxiv" | "biorxiv" | "journal";

export interface AcademicProfilePayload {
  orcid_id?: string | null;
  openalex_author_id?: string | null;
  semantic_scholar_id?: string | null;
  display_name?: string | null;
  affiliation?: string | null;
}

export interface AcademicProfileResponse {
  orcid_id: string | null;
  openalex_author_id: string | null;
  semantic_scholar_id: string | null;
  display_name: string | null;
  affiliation: string | null;
  works_count: number;
  cited_by_count: number;
  h_index: number;
  last_synced_at: string | null;
  updated_at: string;
}

export interface PlatformStatusItem {
  found: boolean;
  label: string;
  url: string | null;
  record_id: string | null;
  status: string | null;
  citations: number | null;
  error: string | null;
}

export interface TrackedPublicationResponse {
  id: string;
  paper_id: string | null;
  doi: string | null;
  title: string;
  year: number | null;
  venue: string | null;
  work_type: string | null;
  citation_count: number;
  is_open_access: boolean;
  oa_url: string | null;
  publication_status: PublicationStatus;
  platforms: Record<string, PlatformStatusItem>;
  external_links: Record<string, string>;
  copyright_guidance: string;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DepositRecordResponse {
  id: string;
  paper_id: string | null;
  draft_id: string | null;
  platform: DepositPlatform;
  title: string;
  status: DepositStatus;
  remote_id: string | null;
  remote_url: string | null;
  doi: string | null;
  error_message: string | null;
  created_at: string;
}

export interface PublishingOverviewResponse {
  profile: AcademicProfileResponse | null;
  publications: TrackedPublicationResponse[];
  deposits: DepositRecordResponse[];
}

export interface AcademicSyncRequest {
  orcid_id?: string | null;
  openalex_author_id?: string | null;
  semantic_scholar_id?: string | null;
  display_name?: string | null;
}

export interface AcademicSyncResponse {
  profile: AcademicProfileResponse;
  synced_count: number;
  publications: TrackedPublicationResponse[];
  warnings: string[];
}

export interface PublicationCheckRequest {
  doi?: string | null;
  title?: string | null;
  paper_id?: string | null;
  save_to_tracker?: boolean;
}

export interface OrcidPushRequest {
  orcid_id: string;
  title: string;
  doi?: string | null;
  year?: number | null;
  venue?: string | null;
  work_type?: string;
  url?: string | null;
  paper_id?: string | null;
  draft_id?: string | null;
}

export interface SubmissionPackageRequest {
  target: SubmissionPackageTarget;
  title: string;
  authors: string[];
  abstract: string;
  keywords: string[];
  license_id?: string;
  draft_id?: string | null;
  paper_id?: string | null;
}

// --- Academic Research & Publication Autopilot (Phases 1–4) ---

export type HarvestSource = "openalex" | "arxiv" | "semantic_scholar" | "europe_pmc";

export interface AutopilotHarvestRequest {
  topic: string;
  keywords?: string[];
  year_from?: number | null;
  year_to?: number | null;
  sources?: HarvestSource[];
  max_results_per_source?: number;
  open_access_only?: boolean;
}

export interface HarvestCandidate {
  candidate_id: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  doi: string | null;
  abstract: string;
  citation_count: number;
  source: HarvestSource;
  url: string | null;
  oa_pdf_url: string | null;
  is_open_access: boolean;
  relevance_score: number;
  prisma_decision: ScreeningStatus;
  prisma_rationale: string;
  citation_key: string;
}

export interface AutopilotHarvestResponse {
  topic: string;
  total_found: number;
  deduplicated_count: number;
  candidates: HarvestCandidate[];
  warnings: string[];
}

export interface AutopilotImportRequest {
  candidates: HarvestCandidate[];
  project_id?: string | null;
  new_project_name?: string | null;
  download_oa_pdfs?: boolean;
  max_pdf_downloads?: number;
}

export interface AutopilotImportResponse {
  project_id: string | null;
  project_name: string | null;
  references_saved: number;
  pdfs_enqueued: number;
  pdf_job_ids: string[];
  skipped_pdfs: string[];
}

export interface AutopilotSynthesizeRequest {
  project_id?: string | null;
  topic?: string | null;
  use_llm?: boolean;
  locale?: UiLocale | null;
}

export interface SynthesisHypothesisItem {
  id: string;
  statement: string;
  rationale: string;
  independent_variable: string | null;
  dependent_variable: string | null;
  recommended_method: string | null;
}

export interface SynthesisScaleItem {
  name: string;
  variable_label: string | null;
  cronbach_alpha: number | null;
  item_count: number | null;
  paper_title: string;
  citation_key: string | null;
}

export interface AutopilotSynthesisResponse {
  project_id: string | null;
  paper_count: number;
  reference_count: number;
  claim_count: number;
  scale_count: number;
  gap_count: number;
  contradiction_count: number;
  executive_summary: string;
  top_gaps: ResearchGap[];
  top_contradictions: ContradictionCluster[];
  hypotheses: SynthesisHypothesisItem[];
  recommended_scales: SynthesisScaleItem[];
  mode_used: "llm" | "deterministic";
}

export interface AutopilotDraftRequest {
  title: string;
  project_id?: string | null;
  research_question?: string;
  study_design?: string;
  empirical_findings_notes?: string;
  citation_style?: CitationStyle;
  save_as_draft?: boolean;
  use_llm?: boolean;
  locale?: UiLocale | null;
}

export interface AutopilotDraftResponse {
  draft_id: string | null;
  title: string;
  content_markdown: string;
  word_count: number;
  verified_citations: string[];
  stripped_hallucinated_citations: string[];
  mode_used: "llm" | "deterministic";
}

export interface JournalMatchRequest {
  topic?: string;
  abstract?: string;
  prefer_open_access?: boolean;
  max_apc_usd?: number | null;
  limit?: number;
}

export interface JournalRecommendation {
  source_id: string;
  name: string;
  issn: string | null;
  publisher: string | null;
  is_open_access: boolean;
  is_diamond_oa: boolean;
  apc_usd: number | null;
  two_yr_mean_citedness: number | null;
  works_count: number;
  homepage_url: string | null;
  match_score: number;
  rationale: string;
}

export interface JournalMatchResponse {
  query: string;
  journals: JournalRecommendation[];
  warnings: string[];
}

export interface PreReviewRequest {
  draft_id?: string | null;
  title?: string;
  content_markdown?: string;
  target_journal?: string;
  authors?: string[];
  use_llm?: boolean;
  locale?: UiLocale | null;
}

export interface PreReviewIssue {
  category: string;
  severity: "major" | "minor";
  message: string;
  recommendation: string;
}

export interface PreReviewResponse {
  readiness_score: number;
  word_count: number;
  sections_present: string[];
  sections_missing: string[];
  valid_citations: string[];
  unknown_citations: string[];
  strengths: string[];
  major_issues: PreReviewIssue[];
  minor_issues: PreReviewIssue[];
  ethics_checklist: string[];
  cover_letter: string;
  highlights: string[];
  mode_used: "llm" | "deterministic";
}
