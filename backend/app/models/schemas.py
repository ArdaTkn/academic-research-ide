from __future__ import annotations

from enum import StrEnum
from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator

T = TypeVar("T")


class IngestionStatus(StrEnum):
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    PARTIAL = "partial"
    FAILED = "failed"


class VariableRole(StrEnum):
    INDEPENDENT = "independent"
    DEPENDENT = "dependent"
    MEDIATOR = "mediator"
    MODERATOR = "moderator"
    CONTROL = "control"
    OUTCOME = "outcome"


class RelationshipDirection(StrEnum):
    POSITIVE = "positive"
    NEGATIVE = "negative"
    INSIGNIFICANT = "insignificant"
    MIXED = "mixed"
    CURVILINEAR = "curvilinear"


class ClaimType(StrEnum):
    MAIN_FINDING = "main_finding"
    HYPOTHESIS = "hypothesis"
    LIMITATION = "limitation"
    THEORETICAL = "theoretical"
    METHODOLOGICAL = "methodological"


class AuditOverallStatus(StrEnum):
    SUPPORTED = "supported"
    WARNING = "warning"
    CONTRADICTED = "contradicted"
    UNSUPPORTED = "unsupported"


class AuditFindingType(StrEnum):
    UNSUPPORTED_CLAIM = "unsupported_claim"
    CONTRADICTION = "contradiction"
    SUPPORTING_EVIDENCE = "supporting_evidence"
    STYLE_DEVIATION = "style_deviation"
    MISSING_CITATION = "missing_citation"


class Severity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    ERROR = "error"


class JobStatus(StrEnum):
    QUEUED = "queued"
    EXTRACTING_TEXT = "extracting_text"
    PARSING_LLM = "parsing_llm"
    INDEXING_VECTORS = "indexing_vectors"
    COMPLETED = "completed"
    FAILED = "failed"


class GroundingStatus(StrEnum):
    VERIFIED = "verified"
    PARTIAL = "partial"
    UNVERIFIED = "unverified"


class ScreeningStatus(StrEnum):
    UNSCREENED = "unscreened"
    INCLUDED = "included"
    EXCLUDED = "excluded"
    MAYBE = "maybe"


class ContractModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


# --- Çekirdek Alan Modelleri (Core Domain Models) ---


class PaperCreate(ContractModel):
    file_path: str = Field(min_length=1)


class Paper(ContractModel):
    id: str
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = Field(default=None, ge=1800, le=2100)
    journal: str | None = None
    doi: str | None = None
    citation_key: str | None = None
    abstract: str | None = None
    language: str = "en"
    file_path: str
    file_hash_sha256: str
    page_count: int = Field(ge=1)
    sample_size: int | None = Field(default=None, ge=0)
    sample_population: str | None = None
    sampling_method: str | None = None
    study_context: str | None = None
    statistical_methods: list[str] = Field(default_factory=list)
    research_design: str | None = None
    ingestion_status: IngestionStatus
    ingestion_error: str | None = None
    screening_status: ScreeningStatus | None = None
    screening_note: str | None = None
    created_at: str
    updated_at: str


class Claim(ContractModel):
    id: str
    paper_id: str
    claim_text: str = Field(min_length=1)
    claim_type: ClaimType
    page_number: int = Field(ge=1)
    section_name: str | None = None
    quote_snippet: str | None = None
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    grounding_score: float = Field(default=0.0, ge=0.0, le=1.0)
    grounding_note: str | None = None
    confidence_score: float = Field(ge=0.0, le=1.0)
    created_at: str


class Variable(ContractModel):
    id: str
    canonical_name: str
    normalized_key: str
    display_label: str
    aliases: list[str] = Field(default_factory=list)
    definition: str | None = None
    domain_tag: str | None = None
    created_at: str
    updated_at: str


class PaperVariable(ContractModel):
    id: str
    paper_id: str
    variable_id: str
    role: VariableRole
    local_name: str
    page_number: int | None = Field(default=None, ge=1)


class Relationship(ContractModel):
    id: str
    paper_id: str
    source_variable_id: str
    target_variable_id: str
    source_role: VariableRole | None = None
    target_role: VariableRole | None = None
    direction: RelationshipDirection
    effect_size: float | None = None
    effect_metric: str | None = None
    p_value: str | None = None
    statistical_method: str | None = None
    mediator_variable_id: str | None = None
    moderator_variable_id: str | None = None
    sample_subgroup: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    grounding_score: float = Field(default=0.0, ge=0.0, le=1.0)
    grounding_note: str | None = None
    confidence_score: float = Field(ge=0.0, le=1.0)
    created_at: str


class Scale(ContractModel):
    id: str
    paper_id: str
    variable_id: str | None = None
    name: str = Field(min_length=1)
    original_authors: str | None = None
    original_year: int | None = Field(default=None, ge=1800, le=2100)
    item_count: int | None = Field(default=None, gt=0)
    cronbach_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    composite_reliability: float | None = Field(default=None, ge=0.0, le=1.0)
    ave: float | None = Field(default=None, ge=0.0, le=1.0)
    response_format: str | None = None
    language: str | None = None
    sample_size_override: int | None = Field(default=None, ge=0)
    adaptation_notes: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    grounding_score: float = Field(default=0.0, ge=0.0, le=1.0)
    grounding_note: str | None = None
    created_at: str


class StyleProfile(ContractModel):
    id: str
    name: str
    source_files: list[str] = Field(default_factory=list)
    tone: str
    avg_sentence_length: float = Field(ge=0.0)
    passive_voice_ratio: float = Field(ge=0.0, le=1.0)
    hedging_phrases: list[str] = Field(default_factory=list)
    transition_phrases: list[str] = Field(default_factory=list)
    citation_style: str = "APA 7"
    lexical_preferences: dict[str, Any] = Field(default_factory=dict)
    system_prompt_summary: str
    is_active: bool = False
    created_at: str
    updated_at: str


class Draft(ContractModel):
    id: str
    title: str
    content_markdown: str
    style_profile_id: str | None = None
    project_id: str | None = None
    created_at: str
    updated_at: str


class AuditFinding(ContractModel):
    id: str
    audit_result_id: str
    finding_type: AuditFindingType
    severity: Severity
    excerpt: str
    explanation: str
    suggestion: str | None = None
    related_paper_id: str | None = None
    related_claim_id: str | None = None
    related_relationship_id: str | None = None
    page_number: int | None = Field(default=None, ge=1)
    quote_snippet: str | None = None
    is_dismissed: bool = False
    created_at: str


class AuditResult(ContractModel):
    id: str
    draft_id: str
    paragraph_index: int = Field(ge=0)
    paragraph_hash: str
    paragraph_text: str
    overall_status: AuditOverallStatus
    style_alignment_score: float = Field(ge=0.0, le=1.0)
    evidence_coverage_score: float = Field(ge=0.0, le=1.0)
    summary: str
    model_used: str
    findings: list[AuditFinding] = Field(default_factory=list)
    created_at: str


class IngestionJob(ContractModel):
    id: str
    paper_id: str | None = None
    file_path: str
    status: JobStatus
    progress_percent: int = Field(ge=0, le=100)
    current_stage_message: str | None = None
    error_detail: str | None = None
    started_at: str | None = None
    completed_at: str | None = None
    created_at: str


# --- LLM Yapılandırılmış Çıkarım Şeması (Extraction Payload) ---


def _require_non_blank(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Metin alanı boş bırakılamaz.")
    return cleaned


class ExtractedMetadata(ContractModel):
    title: str = Field(min_length=1)
    authors: list[str] = Field(default_factory=list)
    year: int | None = Field(default=None, ge=1800, le=2100)
    journal: str | None = None
    doi: str | None = None
    abstract: str | None = None
    language: str = "en"

    @field_validator("title")
    @classmethod
    def _validate_title(cls, v: str) -> str:
        return _require_non_blank(v)


class ExtractedSampleProfile(ContractModel):
    sample_size: int | None = Field(default=None, ge=0)
    sample_population: str | None = None
    sampling_method: str | None = None
    study_context: str | None = None
    statistical_methods: list[str] = Field(default_factory=list)
    research_design: str | None = None


class ExtractedVariable(ContractModel):
    name: str = Field(min_length=1)
    role: VariableRole
    definition: str | None = None
    page_number: int | None = Field(default=None, ge=1)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return _require_non_blank(v)


class ExtractedRelationship(ContractModel):
    source_variable: str = Field(min_length=1)
    target_variable: str = Field(min_length=1)
    source_role: VariableRole | None = None
    target_role: VariableRole | None = None
    direction: RelationshipDirection
    effect_size: float | None = None
    effect_metric: str | None = None
    p_value: str | None = None
    statistical_method: str | None = None
    mediator_variable: str | None = None
    moderator_variable: str | None = None
    sample_subgroup: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None
    confidence_score: float = Field(default=0.8, ge=0.0, le=1.0)

    @field_validator("source_variable", "target_variable")
    @classmethod
    def _validate_var_names(cls, v: str) -> str:
        return _require_non_blank(v)


class ExtractedScale(ContractModel):
    variable_name: str | None = None
    name: str = Field(min_length=1)
    original_authors: str | None = None
    original_year: int | None = Field(default=None, ge=1800, le=2100)
    item_count: int | None = Field(default=None, gt=0)
    cronbach_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    composite_reliability: float | None = Field(default=None, ge=0.0, le=1.0)
    ave: float | None = Field(default=None, ge=0.0, le=1.0)
    response_format: str | None = None
    language: str | None = None
    sample_size_override: int | None = Field(default=None, ge=0)
    adaptation_notes: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None

    @field_validator("name")
    @classmethod
    def _validate_scale_name(cls, v: str) -> str:
        return _require_non_blank(v)


class ExtractedClaim(ContractModel):
    claim_text: str = Field(min_length=1)
    claim_type: ClaimType
    page_number: int = Field(ge=1)
    section_name: str | None = None
    quote_snippet: str | None = None
    confidence_score: float = Field(default=0.8, ge=0.0, le=1.0)

    @field_validator("claim_text")
    @classmethod
    def _validate_claim_text(cls, v: str) -> str:
        return _require_non_blank(v)


class PaperExtractionPayload(ContractModel):
    metadata: ExtractedMetadata
    sample_profile: ExtractedSampleProfile
    variables: list[ExtractedVariable] = Field(default_factory=list)
    relationships: list[ExtractedRelationship] = Field(default_factory=list)
    scales: list[ExtractedScale] = Field(default_factory=list)
    claims: list[ExtractedClaim] = Field(default_factory=list)


# --- Sekme Bazlı Görünüm & İstek Modelleri ---


class GraphNode(ContractModel):
    variable_id: str
    canonical_name: str
    display_label: str
    domain_tag: str | None = None
    paper_count: int
    roles_seen: list[VariableRole] = Field(default_factory=list)
    degree_centrality: float = 0.0


class GraphEdge(ContractModel):
    edge_key: str
    source_variable_id: str
    target_variable_id: str
    total_studies: int
    positive_count: int = 0
    negative_count: int = 0
    insignificant_count: int = 0
    mixed_count: int = 0
    curvilinear_count: int = 0
    dominant_direction: RelationshipDirection
    has_contradiction: bool = False
    relationship_ids: list[str] = Field(default_factory=list)


class ResearchGap(ContractModel):
    source_variable_id: str
    source_label: str
    target_variable_id: str
    target_label: str
    co_occurrence_neighbors: int
    direct_study_count: int
    gap_score: float = Field(ge=0.0, le=1.0)
    rationale: str


class ContradictionPaperSide(ContractModel):
    paper_id: str
    paper_title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    sample_size: int | None = None
    statistical_method: str | None = None
    relationship_id: str
    direction: RelationshipDirection
    effect_size: float | None = None
    effect_metric: str | None = None
    p_value: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    grounding_score: float = Field(default=0.0, ge=0.0, le=1.0)
    grounding_note: str | None = None


class ContradictionCluster(ContractModel):
    edge_key: str
    source_variable_id: str
    source_label: str
    target_variable_id: str
    target_label: str
    contradiction_score: float = Field(ge=0.0, le=1.0)
    opposing_sides: list[ContradictionPaperSide] = Field(default_factory=list)


class GraphResponse(ContractModel):
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    gaps: list[ResearchGap] = Field(default_factory=list)
    contradictions: list[ContradictionCluster] = Field(default_factory=list)


class ScaleMatrixRow(ContractModel):
    scale_id: str
    paper_id: str
    paper_title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    variable_id: str | None = None
    variable_label: str | None = None
    scale_name: str
    original_authors: str | None = None
    original_year: int | None = None
    item_count: int | None = None
    cronbach_alpha: float | None = None
    composite_reliability: float | None = None
    ave: float | None = None
    response_format: str | None = None
    sample_size: int | None = None
    sample_population: str | None = None
    statistical_methods: list[str] = Field(default_factory=list)
    research_design: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str | None = None
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    grounding_score: float = Field(default=0.0, ge=0.0, le=1.0)
    grounding_note: str | None = None


class ScaleMatrixFilter(ContractModel):
    search: str | None = None
    variable_id: str | None = None
    min_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    max_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    min_sample_size: int | None = Field(default=None, ge=0)
    statistical_method: str | None = None
    year_from: int | None = Field(default=None, ge=1800, le=2100)
    year_to: int | None = Field(default=None, ge=1800, le=2100)
    grounding_status: GroundingStatus | None = None
    project_id: str | None = None
    include_excluded: bool = False
    sort_by: str = "year"
    sort_dir: Literal["asc", "desc"] = "desc"
    limit: int = Field(default=50, ge=1, le=500)
    offset: int = Field(default=0, ge=0)


class PdfHighlightBox(ContractModel):
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    w: float = Field(ge=0.0, le=1.0)
    h: float = Field(ge=0.0, le=1.0)


class PdfPageRenderResponse(ContractModel):
    paper_id: str
    paper_title: str
    page_number: int = Field(ge=1)
    page_count: int = Field(ge=1)
    width: float = Field(gt=0.0)
    height: float = Field(gt=0.0)
    image_data_url: str
    page_text: str
    quote_query: str | None = None
    match_found: bool = False
    highlights: list[PdfHighlightBox] = Field(default_factory=list)


class ScaleMatrixResponse(ContractModel):
    items: list[ScaleMatrixRow] = Field(default_factory=list)
    total: int
    limit: int
    offset: int


class AuditParagraphRequest(ContractModel):
    paragraph_index: int = Field(ge=0)
    paragraph_text: str = Field(min_length=1)
    style_profile_id: str | None = None
    force_refresh: bool = False
    mode: Literal["fast", "deep"] = "fast"
    locale: Literal["en", "tr"] | None = None


class StyleExtractRequest(ContractModel):
    name: str = Field(min_length=1)
    file_paths: list[str] = Field(default_factory=list)
    raw_texts: list[str] = Field(default_factory=list)
    set_active: bool = True
    locale: Literal["en", "tr"] | None = None


class ApiError(ContractModel):
    error_code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
    request_id: str | None = None


class PaginatedResponse(ContractModel, Generic[T]):
    items: list[T]
    total: int
    limit: int
    offset: int


class HealthResponse(ContractModel):
    status: str
    version: str
    sqlite_ok: bool
    lancedb_ok: bool
    active_llm_provider: str
    active_llm_model: str


# --- Endpoint İstek / Yanıt Yardımcıları (Bölüm E) ---


AiMode = Literal["ai", "library_only"]


class ConfigResponse(ContractModel):
    llm_provider: str
    llm_model: str
    llm_base_url: str
    embedding_provider: str
    embedding_base_url: str | None = None
    embedding_model: str
    embedding_dim: int
    ui_locale: Literal["en", "tr"] = "en"
    ai_mode: AiMode = "ai"
    onboarding_completed: bool = False
    watch_folder_path: str | None = None
    watch_folder_enabled: bool = False
    watch_folder_interval_sec: int = 30
    has_api_key: bool
    llm_api_key_masked: str = ""


class ConfigPatchRequest(ContractModel):
    llm_provider: str | None = None
    llm_model: str | None = None
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    embedding_provider: str | None = None
    embedding_base_url: str | None = None
    embedding_model: str | None = None
    embedding_dim: int | None = Field(default=None, gt=0)
    ui_locale: Literal["en", "tr"] | None = None
    ai_mode: AiMode | None = None
    onboarding_completed: bool | None = None
    watch_folder_path: str | None = None
    watch_folder_enabled: bool | None = None
    watch_folder_interval_sec: int | None = Field(default=None, ge=5, le=3600)


class ConnectionTestRequest(ContractModel):
    llm_provider: str | None = None
    llm_base_url: str | None = None
    llm_model: str | None = None
    llm_api_key: str | None = None


class ConnectionTestResponse(ContractModel):
    ok: bool
    provider: str
    base_url: str
    latency_ms: int
    available_models: list[str] = Field(default_factory=list)
    model_found: bool | None = None
    message: str


class IngestPathsRequest(ContractModel):
    file_paths: list[str] = Field(min_length=1)
    project_id: str | None = None
    allow_scanned: bool = False


class PaperDetailResponse(ContractModel):
    paper: Paper
    variables: list[PaperVariable] = Field(default_factory=list)
    relationships: list[Relationship] = Field(default_factory=list)
    scales: list[Scale] = Field(default_factory=list)
    claims: list[Claim] = Field(default_factory=list)


class DeletePaperResponse(ContractModel):
    deleted: bool
    paper_id: str


class VariableMergeRequest(ContractModel):
    source_variable_ids: list[str] = Field(min_length=1)
    target_variable_id: str = Field(min_length=1)


class MethodCountItem(ContractModel):
    method: str
    count: int


class DraftCreateRequest(ContractModel):
    title: str = Field(min_length=1)
    content_markdown: str = ""
    style_profile_id: str | None = None
    project_id: str | None = None


class DraftUpdateRequest(ContractModel):
    title: str | None = None
    content_markdown: str | None = None
    style_profile_id: str | None = None
    project_id: str | None = None


class DeleteDraftResponse(ContractModel):
    deleted: bool
    draft_id: str


class DismissFindingRequest(ContractModel):
    is_dismissed: bool


# --- Faz 7: Atıf / Kaynakça Modelleri (Bölüm E 6.7) ---


class ExternalReference(ContractModel):
    id: str
    citation_key: str
    entry_type: str = "article"
    title: str = Field(min_length=1)
    authors: list[str] = Field(default_factory=list)
    year: int | None = Field(default=None, ge=1800, le=2100)
    journal: str | None = None
    doi: str | None = None
    url: str | None = None
    source_format: Literal["bibtex", "ris", "manual"] = "manual"
    raw_entry: str | None = None
    matched_paper_id: str | None = None
    created_at: str
    updated_at: str


class CitationSuggestion(ContractModel):
    paper_id: str | None = None
    external_reference_id: str | None = None
    source: Literal["paper", "external_reference"] = "paper"
    citation_key: str
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    journal: str | None = None
    doi: str | None = None
    inline_label: str


class CitationImportItem(ContractModel):
    citation_key: str
    title: str
    status: Literal["imported", "matched", "skipped"]
    matched_paper_id: str | None = None


class CitationImportResult(ContractModel):
    total_entries: int
    imported: int
    matched: int
    skipped: int
    linked_pdf_paths_found: int = 0
    linked_pdfs_enqueued: int = 0
    items: list[CitationImportItem] = Field(default_factory=list)


class CitationImportRequest(ContractModel):
    content: str = Field(min_length=1)
    format: Literal["bibtex", "ris"] | None = None
    ingest_linked_pdfs: bool = False
    project_id: str | None = None


class BibliographyRequest(ContractModel):
    citation_style: str | None = None


class BibliographyEntry(ContractModel):
    citation_key: str
    formatted_reference: str
    source: Literal["paper", "external_reference"]
    paper_id: str | None = None
    external_reference_id: str | None = None


class BibliographyResponse(ContractModel):
    draft_id: str
    citation_style: str
    entries: list[BibliographyEntry] = Field(default_factory=list)
    unresolved_keys: list[str] = Field(default_factory=list)


class DeleteReferenceResponse(ContractModel):
    deleted: bool
    reference_id: str


# --- Faz 9: Projeler / PRISMA / Satır İçi Düzenleme / DOI-OpenAlex Zenginleştirme ---


class Project(ContractModel):
    id: str
    name: str
    description: str | None = None
    color: str = "#935711"
    paper_count: int = 0
    included_count: int = 0
    excluded_count: int = 0
    maybe_count: int = 0
    unscreened_count: int = 0
    created_at: str
    updated_at: str


class ProjectCreateRequest(ContractModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = None
    color: str = "#935711"

    @field_validator("name")
    @classmethod
    def _validate_project_name(cls, v: str) -> str:
        return _require_non_blank(v)


class ProjectUpdateRequest(ContractModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    color: str | None = None


class ProjectDeleteResponse(ContractModel):
    deleted: bool
    project_id: str


class ProjectPaperMembership(ContractModel):
    project_id: str
    paper_id: str
    screening_status: ScreeningStatus
    screening_note: str | None = None
    added_at: str
    updated_at: str


class ProjectPaperRemoveResponse(ContractModel):
    removed: bool
    project_id: str
    paper_id: str


class ScreeningUpdateRequest(ContractModel):
    screening_status: ScreeningStatus
    screening_note: str | None = None


class PrismaExclusionReason(ContractModel):
    reason: str
    count: int


class ProjectPrismaSummary(ContractModel):
    project_id: str
    project_name: str
    identified: int
    screened: int
    unscreened: int
    included: int
    excluded: int
    maybe: int
    exclusion_reasons: list[PrismaExclusionReason] = Field(default_factory=list)


class PaperUpdateRequest(ContractModel):
    title: str | None = Field(default=None, min_length=1)
    authors: list[str] | None = None
    year: int | None = Field(default=None, ge=1800, le=2100)
    journal: str | None = None
    doi: str | None = None
    abstract: str | None = None
    sample_size: int | None = Field(default=None, ge=0)
    sample_population: str | None = None
    sampling_method: str | None = None
    study_context: str | None = None
    statistical_methods: list[str] | None = None
    research_design: str | None = None


class ScaleUpdateRequest(ContractModel):
    name: str | None = Field(default=None, min_length=1)
    original_authors: str | None = None
    original_year: int | None = Field(default=None, ge=1800, le=2100)
    item_count: int | None = Field(default=None, gt=0)
    cronbach_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    composite_reliability: float | None = Field(default=None, ge=0.0, le=1.0)
    ave: float | None = Field(default=None, ge=0.0, le=1.0)
    response_format: str | None = None
    language: str | None = None
    adaptation_notes: str | None = None
    mark_verified: bool = True


class RelationshipUpdateRequest(ContractModel):
    direction: RelationshipDirection | None = None
    effect_size: float | None = None
    effect_metric: str | None = None
    p_value: str | None = None
    statistical_method: str | None = None
    sample_subgroup: str | None = None
    mark_verified: bool = True


class MetadataEnrichResponse(ContractModel):
    paper: Paper
    source: Literal["crossref", "openalex", "none"]
    updated_fields: list[str] = Field(default_factory=list)
    citation_count: int | None = None
    open_access_url: str | None = None
    message: str


class DoiLookupRequest(ContractModel):
    doi: str = Field(min_length=3)


class DoiLookupResponse(ContractModel):
    reference: ExternalReference
    source: Literal["crossref", "openalex"]
    citation_count: int | None = None
    open_access_url: str | None = None
    already_existed: bool = False


# --- Faz 10: Kanıtlı Q&A, Derin Denetçi & Stil Yeniden Yazım, Boşluk -> Hipotez ---


class ChatHistoryTurn(ContractModel):
    role: Literal["user", "assistant"]
    content: str


class QAAskRequest(ContractModel):
    question: str = Field(min_length=2, max_length=2000)
    project_id: str | None = None
    use_llm: bool = True
    max_sources: int = Field(default=6, ge=1, le=15)
    history: list[ChatHistoryTurn] = Field(default_factory=list)
    locale: Literal["en", "tr"] | None = None


class QACitation(ContractModel):
    citation_index: int = Field(ge=1)
    paper_id: str
    paper_title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    citation_key: str | None = None
    page_number: int = Field(ge=1)
    quote_snippet: str
    source_type: Literal["claim", "relationship", "scale", "chunk"]
    grounding_status: GroundingStatus = GroundingStatus.UNVERIFIED
    relevance_score: float = Field(ge=0.0, le=1.0)


class QAAnswerResponse(ContractModel):
    question: str
    answer_markdown: str
    citations: list[QACitation] = Field(default_factory=list)
    mode_used: Literal["llm", "extractive", "extractive_fallback"]
    model_used: str
    project_id: str | None = None


class RewriteParagraphRequest(ContractModel):
    paragraph_text: str = Field(min_length=1)
    style_profile_id: str | None = None
    goal: Literal["style_match", "academic_tone", "hedging", "concise"] = "style_match"
    use_llm: bool = True
    locale: Literal["en", "tr"] | None = None


class RewriteParagraphResponse(ContractModel):
    draft_id: str
    original_text: str
    rewritten_text: str
    rationale: str
    changes_summary: list[str] = Field(default_factory=list)
    style_examples_used: list[str] = Field(default_factory=list)
    mode_used: Literal["llm", "rule_fallback"]
    model_used: str


class GapProposalRequest(ContractModel):
    source_variable_id: str = Field(min_length=1)
    target_variable_id: str = Field(min_length=1)
    project_id: str | None = None
    use_llm: bool = True
    locale: Literal["en", "tr"] | None = None


class RecommendedScaleItem(ContractModel):
    scale_id: str
    scale_name: str
    variable_label: str
    paper_id: str
    paper_title: str
    citation_key: str | None = None
    cronbach_alpha: float | None = None
    item_count: int | None = None
    page_number: int = Field(ge=1)


class ProposedHypothesis(ContractModel):
    code: str
    statement: str
    rationale: str
    mediator_or_moderator: str | None = None


class GapProposalResponse(ContractModel):
    source_variable_id: str
    source_label: str
    target_variable_id: str
    target_label: str
    research_questions: list[str] = Field(default_factory=list)
    hypotheses: list[ProposedHypothesis] = Field(default_factory=list)
    bridging_variables: list[str] = Field(default_factory=list)
    recommended_scales: list[RecommendedScaleItem] = Field(default_factory=list)
    suggested_methodology: str
    mode_used: Literal["llm", "deterministic"]
    model_used: str


# --- Faz 11: Nöron Haritası, Forest Plot Meta-Analiz & Özet Dashboard ---


class NeuralNode(ContractModel):
    id: str
    kind: Literal["concept", "paper", "claim"]
    label: str
    subtitle: str | None = None
    weight: float = Field(default=1.0, ge=0.0)
    paper_id: str | None = None
    variable_id: str | None = None
    page_number: int | None = None
    year: int | None = None
    grounding_status: GroundingStatus | None = None
    quote_snippet: str | None = None


class NeuralSynapse(ContractModel):
    id: str
    source: str
    target: str
    kind: Literal["causal", "mentions", "supports_claim", "semantic_bridge"]
    weight: float = Field(default=0.5, ge=0.0, le=1.0)
    direction: RelationshipDirection | None = None
    has_contradiction: bool = False
    label: str | None = None


class NeuralMapStats(ContractModel):
    concept_count: int
    paper_count: int
    claim_count: int
    synapse_count: int
    semantic_bridges: int


class NeuralMapResponse(ContractModel):
    nodes: list[NeuralNode] = Field(default_factory=list)
    synapses: list[NeuralSynapse] = Field(default_factory=list)
    stats: NeuralMapStats


class ForestStudyEffect(ContractModel):
    relationship_id: str
    paper_id: str
    paper_title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    sample_size: int | None = None
    effect_size: float
    effect_metric: str | None = None
    direction: RelationshipDirection
    standard_error: float
    ci_low: float
    ci_high: float
    weight_pct: float
    estimated_se: bool = False
    page_number: int = Field(ge=1)


class EdgeMetaAnalysisResponse(ContractModel):
    edge_key: str
    source_label: str
    target_label: str
    study_count: int
    total_sample_size: int
    pooled_effect: float | None = None
    ci_low: float | None = None
    ci_high: float | None = None
    heterogeneity_q: float | None = None
    heterogeneity_i2: float | None = None
    metrics_seen: list[str] = Field(default_factory=list)
    mixed_metrics_warning: bool = False
    studies: list[ForestStudyEffect] = Field(default_factory=list)


class YearCountItem(ContractModel):
    year: int
    count: int


class TopVariableItem(ContractModel):
    variable_id: str
    display_label: str
    paper_count: int


class OverviewAnalyticsResponse(ContractModel):
    project_id: str | None = None
    total_papers: int
    completed_papers: int
    total_variables: int
    total_relationships: int
    total_scales: int
    total_claims: int
    total_drafts: int
    grounding_verified_pct: float
    grounding_partial_pct: float
    grounding_unverified_pct: float
    contradiction_count: int
    gap_count: int
    papers_by_year: list[YearCountItem] = Field(default_factory=list)
    top_methods: list[MethodCountItem] = Field(default_factory=list)
    top_variables: list[TopVariableItem] = Field(default_factory=list)
    top_gaps: list[ResearchGap] = Field(default_factory=list)
    prisma_summary: ProjectPrismaSummary | None = None


# --- Faz 12: Coklu Atif Stilleri, Yayin Disa Aktarim, PDF Arama/Notlar & Izleme Klasoru ---


CitationStyle = Literal["apa7", "ieee", "chicago", "mla", "vancouver"]
DraftExportFormat = Literal["docx", "latex", "latex_zip"]
NoteColor = Literal["amber", "sage", "sky", "rose"]


class PaperNote(ContractModel):
    id: str
    paper_id: str
    page_number: int = Field(ge=1)
    quote_text: str | None = None
    note_text: str
    color: NoteColor = "amber"
    created_at: str
    updated_at: str


class PaperNoteCreateRequest(ContractModel):
    page_number: int = Field(ge=1)
    note_text: str = Field(min_length=1)
    quote_text: str | None = None
    color: NoteColor = "amber"


class PaperNoteUpdateRequest(ContractModel):
    note_text: str | None = None
    quote_text: str | None = None
    color: NoteColor | None = None
    page_number: int | None = Field(default=None, ge=1)


class PaperNoteDeleteResponse(ContractModel):
    deleted: bool
    note_id: str


class PdfSearchMatch(ContractModel):
    page_number: int = Field(ge=1)
    snippet: str
    match_count: int = Field(ge=1)
    highlights: list[PdfHighlightBox] = Field(default_factory=list)


class PdfSearchResponse(ContractModel):
    paper_id: str
    query: str
    total_matches: int
    matches: list[PdfSearchMatch] = Field(default_factory=list)


class WatchFolderScanRequest(ContractModel):
    project_id: str | None = None
    folder_path: str | None = None


class WatchFolderScanResponse(ContractModel):
    folder_path: str
    scanned_files: int
    enqueued_count: int
    skipped_existing_count: int
    jobs: list[IngestionJob] = Field(default_factory=list)


# --- v0.7.0: Zero-Terminal First-Run Onboarding, Ollama Pull & Demo Seeding ---


class OllamaStatusResponse(ContractModel):
    running: bool
    base_url: str
    models: list[str] = Field(default_factory=list)
    recommended_models: list[str] = Field(default_factory=list)
    error: str | None = None


class OllamaPullRequest(ContractModel):
    model: str = Field(min_length=1)
    base_url: str | None = None


class DemoSeedResponse(ContractModel):
    project_id: str
    project_name: str
    papers_created: int
    draft_id: str | None = None
    already_existed: bool = False


# --- v0.8.0: Background Watch Folder & Workspace Backup/Restore ---


class WatchFolderStatusResponse(ContractModel):
    enabled: bool
    folder_path: str | None = None
    folder_exists: bool
    interval_sec: int
    running: bool
    last_scan_at: str | None = None
    last_enqueued_count: int = 0
    total_enqueued_count: int = 0
    last_error: str | None = None


class BackupSummaryResponse(ContractModel):
    paper_count: int
    project_count: int
    draft_count: int
    pdf_file_count: int
    total_size_bytes: int
    data_dir: str


class BackupRestoreResponse(ContractModel):
    restored_papers: int
    restored_projects: int
    restored_drafts: int
    restored_pdfs: int
    backup_created_at: str | None = None
    warnings: list[str] = Field(default_factory=list)


# --- v1.0.0: In-App Release Update Checker ---


class UpdateCheckResponse(ContractModel):
    current_version: str
    latest_version: str | None = None
    update_available: bool = False
    checked: bool = False
    release_url: str | None = None
    download_url: str | None = None
    release_notes: str | None = None
    published_at: str | None = None
    error: str | None = None
