# SCHEMA_AND_CONTRACTS.md — Tek Hakikat Kaynağı (Single Source of Truth)

> **Proje:** Academic Research IDE (Tauri v2 + React/TypeScript + Python FastAPI + SQLite/LanceDB)  
> **Son Güncelleme:** 2026-12-14 | **Faz:** Faz 16 / v1.0.0 GA (Çok Platformlu Dağıtım Hattı, Uygulama İçi Güncelleme Denetleyici & Son Kullanıcı Vitrini) | **Sorumlu:** `[Agent-Architect]`  
> **Kural:** Tüm ajanlar ve LLM oturumları veritabanı, Pydantic v2, FastAPI HTTP/SSE ve TypeScript tiplerini yalnızca bu dosyadaki tanımlara birebir sadık kalarak üretir. Şema değişikliği gerektiğinde önce bu dosya güncellenir, ardından `DECISION_LOG.md` içine kayıt düşülür.

---

## 1. Genel Kontrat Kuralları (Global Conventions)

1. **Kimlikler (IDs):** Tüm birincil ve yabancı anahtarlar UUIDv4 dizesidir (`TEXT PRIMARY KEY` / `str` / `string`).
2. **Zaman Damgaları (Timestamps):** ISO-8601 UTC formatında dize (`YYYY-MM-DDTHH:MM:SSZ`, örn. `2026-11-24T18:00:00Z`).
3. **Alan Adlandırma (Naming):** SQLite sütunları, Pydantic v2 modelleri, FastAPI JSON yükleri ve TypeScript arayüzleri dahil **tüm katmanlarda istisnasız `snake_case`** kullanılır. (Farklı LLM oturumları ve ajanlar arasında `camelCase` ↔ `snake_case` dönüşüm hatalarını sıfırlamak için zorunludur.)
4. **JSON Alanları:** SQLite'ta `*_json` sütunları doğrulanmış JSON string olarak saklanır; Pydantic ve TypeScript katmanlarında doğrudan tiplenmiş dizi/nesne (`list[...]`, `T[]`) olarak sunulur.
5. **SQLite Bağlantı Pragmaları:** Her bağlantı açılışında zorunlu olarak çalıştırılır:
   - `PRAGMA foreign_keys = ON;`
   - `PRAGMA journal_mode = WAL;`
   - `PRAGMA busy_timeout = 5000;`
6. **API Temel Adresi:** `http://127.0.0.1:8765/api/v1` (Tauri sidecar başlatıcısı farklı port enjekte edebilir; istemci runtime yapılandırmasından okur).
7. **Sayfa Referansları:** Makaleden çıkarılan her iddia (`Claim`), ilişki (`Relationship`), değişken eşleşmesi (`PaperVariable`), ölçek (`Scale`) ve denetim bulgusu (`AuditFinding`) için `page_number` 1-tabanlı tamsayıdır (`>= 1`).

---

## 2. Bölüm A — SQLite DDL Şeması (`schema.sql` Referansı)

Aşağıdaki SQL bloğu doğrudan `sqlite3` üzerinde çalıştırılabilir tek geçerli DDL referansıdır.

```sql
PRAGMA foreign_keys = ON;

-- 1. Makaleler (Papers)
CREATE TABLE IF NOT EXISTS papers (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL DEFAULT '[]',
    year INTEGER CHECK (year IS NULL OR (year >= 1800 AND year <= 2100)),
    journal TEXT,
    doi TEXT,
    citation_key TEXT,
    abstract TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    file_path TEXT NOT NULL,
    file_hash_sha256 TEXT NOT NULL UNIQUE,
    page_count INTEGER NOT NULL CHECK (page_count >= 1),
    sample_size INTEGER CHECK (sample_size IS NULL OR sample_size >= 0),
    sample_population TEXT,
    sampling_method TEXT,
    study_context TEXT,
    statistical_methods_json TEXT NOT NULL DEFAULT '[]',
    research_design TEXT,
    ingestion_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (ingestion_status IN ('pending', 'processing', 'completed', 'partial', 'failed')),
    ingestion_error TEXT,
    raw_extraction_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2. Sayfa Referanslı Ana İddialar (Claims)
CREATE TABLE IF NOT EXISTS claims (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    claim_text TEXT NOT NULL,
    claim_type TEXT NOT NULL
        CHECK (claim_type IN ('main_finding', 'hypothesis', 'limitation', 'theoretical', 'methodological')),
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    section_name TEXT,
    quote_snippet TEXT,
    grounding_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (grounding_status IN ('verified', 'partial', 'unverified')),
    grounding_score REAL NOT NULL DEFAULT 0.0 CHECK (grounding_score >= 0.0 AND grounding_score <= 1.0),
    grounding_note TEXT,
    confidence_score REAL NOT NULL DEFAULT 0.8 CHECK (confidence_score >= 0.0 AND confidence_score <= 1.0),
    created_at TEXT NOT NULL
);

-- 3. Kanonik Değişkenler / Kavramlar (Variables)
CREATE TABLE IF NOT EXISTS variables (
    id TEXT PRIMARY KEY,
    canonical_name TEXT NOT NULL UNIQUE,
    normalized_key TEXT NOT NULL UNIQUE,
    display_label TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    definition TEXT,
    domain_tag TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 4. Makale-Değişken Rol Eşleşmeleri (Paper Variables)
CREATE TABLE IF NOT EXISTS paper_variables (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    variable_id TEXT NOT NULL REFERENCES variables(id) ON DELETE CASCADE,
    role TEXT NOT NULL
        CHECK (role IN ('independent', 'dependent', 'mediator', 'moderator', 'control', 'outcome')),
    local_name TEXT NOT NULL,
    page_number INTEGER CHECK (page_number IS NULL OR page_number >= 1),
    UNIQUE (paper_id, variable_id, role)
);

-- 5. Değişkenler Arası İlişkiler (Relationships)
CREATE TABLE IF NOT EXISTS relationships (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    source_variable_id TEXT NOT NULL REFERENCES variables(id) ON DELETE CASCADE,
    target_variable_id TEXT NOT NULL REFERENCES variables(id) ON DELETE CASCADE,
    source_role TEXT
        CHECK (source_role IS NULL OR source_role IN ('independent', 'dependent', 'mediator', 'moderator', 'control', 'outcome')),
    target_role TEXT
        CHECK (target_role IS NULL OR target_role IN ('independent', 'dependent', 'mediator', 'moderator', 'control', 'outcome')),
    direction TEXT NOT NULL
        CHECK (direction IN ('positive', 'negative', 'insignificant', 'mixed', 'curvilinear')),
    effect_size REAL,
    effect_metric TEXT,
    p_value TEXT,
    statistical_method TEXT,
    mediator_variable_id TEXT REFERENCES variables(id) ON DELETE SET NULL,
    moderator_variable_id TEXT REFERENCES variables(id) ON DELETE SET NULL,
    sample_subgroup TEXT,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    quote_snippet TEXT,
    grounding_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (grounding_status IN ('verified', 'partial', 'unverified')),
    grounding_score REAL NOT NULL DEFAULT 0.0 CHECK (grounding_score >= 0.0 AND grounding_score <= 1.0),
    grounding_note TEXT,
    confidence_score REAL NOT NULL DEFAULT 0.8 CHECK (confidence_score >= 0.0 AND confidence_score <= 1.0),
    created_at TEXT NOT NULL
);

-- 6. Ölçekler ve Psikometrik Özellikler (Scales)
CREATE TABLE IF NOT EXISTS scales (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    variable_id TEXT REFERENCES variables(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    original_authors TEXT,
    original_year INTEGER CHECK (original_year IS NULL OR (original_year >= 1800 AND original_year <= 2100)),
    item_count INTEGER CHECK (item_count IS NULL OR item_count > 0),
    cronbach_alpha REAL CHECK (cronbach_alpha IS NULL OR (cronbach_alpha >= 0.0 AND cronbach_alpha <= 1.0)),
    composite_reliability REAL CHECK (composite_reliability IS NULL OR (composite_reliability >= 0.0 AND composite_reliability <= 1.0)),
    ave REAL CHECK (ave IS NULL OR (ave >= 0.0 AND ave <= 1.0)),
    response_format TEXT,
    language TEXT,
    sample_size_override INTEGER CHECK (sample_size_override IS NULL OR sample_size_override >= 0),
    adaptation_notes TEXT,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    quote_snippet TEXT,
    grounding_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (grounding_status IN ('verified', 'partial', 'unverified')),
    grounding_score REAL NOT NULL DEFAULT 0.0 CHECK (grounding_score >= 0.0 AND grounding_score <= 1.0),
    grounding_note TEXT,
    created_at TEXT NOT NULL
);

-- 7. Kullanıcı Akademik Stil Profilleri (Style Profiles)
CREATE TABLE IF NOT EXISTS style_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_files_json TEXT NOT NULL DEFAULT '[]',
    tone TEXT NOT NULL,
    avg_sentence_length REAL NOT NULL CHECK (avg_sentence_length >= 0.0),
    passive_voice_ratio REAL NOT NULL CHECK (passive_voice_ratio >= 0.0 AND passive_voice_ratio <= 1.0),
    hedging_phrases_json TEXT NOT NULL DEFAULT '[]',
    transition_phrases_json TEXT NOT NULL DEFAULT '[]',
    citation_style TEXT NOT NULL DEFAULT 'APA 7',
    lexical_preferences_json TEXT NOT NULL DEFAULT '{}',
    system_prompt_summary TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 8. Markdown Taslaklar (Drafts)
CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content_markdown TEXT NOT NULL DEFAULT '',
    style_profile_id TEXT REFERENCES style_profiles(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 9. Paragraf Bazlı Taslak Denetim Sonuçları (Audit Results)
CREATE TABLE IF NOT EXISTS audit_results (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    paragraph_index INTEGER NOT NULL CHECK (paragraph_index >= 0),
    paragraph_hash TEXT NOT NULL,
    paragraph_text TEXT NOT NULL,
    overall_status TEXT NOT NULL
        CHECK (overall_status IN ('supported', 'warning', 'contradicted', 'unsupported')),
    style_alignment_score REAL NOT NULL CHECK (style_alignment_score >= 0.0 AND style_alignment_score <= 1.0),
    evidence_coverage_score REAL NOT NULL CHECK (evidence_coverage_score >= 0.0 AND evidence_coverage_score <= 1.0),
    summary TEXT NOT NULL,
    model_used TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- 10. Denetim Bulguları (Audit Findings)
CREATE TABLE IF NOT EXISTS audit_findings (
    id TEXT PRIMARY KEY,
    audit_result_id TEXT NOT NULL REFERENCES audit_results(id) ON DELETE CASCADE,
    finding_type TEXT NOT NULL
        CHECK (finding_type IN ('unsupported_claim', 'contradiction', 'supporting_evidence', 'style_deviation', 'missing_citation')),
    severity TEXT NOT NULL
        CHECK (severity IN ('info', 'warning', 'error')),
    excerpt TEXT NOT NULL,
    explanation TEXT NOT NULL,
    suggestion TEXT,
    related_paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    related_claim_id TEXT REFERENCES claims(id) ON DELETE SET NULL,
    related_relationship_id TEXT REFERENCES relationships(id) ON DELETE SET NULL,
    page_number INTEGER CHECK (page_number IS NULL OR page_number >= 1),
    quote_snippet TEXT,
    is_dismissed INTEGER NOT NULL DEFAULT 0 CHECK (is_dismissed IN (0, 1)),
    created_at TEXT NOT NULL
);

-- 11. Arka Plan İşlem Kuyruğu (Ingestion Jobs)
CREATE TABLE IF NOT EXISTS ingestion_jobs (
    id TEXT PRIMARY KEY,
    paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    file_path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'extracting_text', 'parsing_llm', 'indexing_vectors', 'completed', 'failed')),
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
    current_stage_message TEXT,
    error_detail TEXT,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

-- 12. İçe Aktarılan Kaynakça Referansları (External References — Faz 7)
CREATE TABLE IF NOT EXISTS external_references (
    id TEXT PRIMARY KEY,
    citation_key TEXT NOT NULL UNIQUE,
    entry_type TEXT NOT NULL DEFAULT 'article'
        CHECK (entry_type IN ('article', 'book', 'chapter', 'proceedings', 'thesis', 'report', 'webpage')),
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL DEFAULT '[]',
    year INTEGER CHECK (year IS NULL OR (year >= 1800 AND year <= 2100)),
    journal TEXT,
    doi TEXT,
    url TEXT,
    source_format TEXT NOT NULL CHECK (source_format IN ('bibtex', 'ris', 'manual')),
    raw_entry TEXT,
    matched_paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 13. Araştırma Projeleri / Koleksiyonlar (Projects — Faz 9)
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT NOT NULL DEFAULT '#935711',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 14. Proje-Makale Üyeliği ve PRISMA Eleme Durumu (Project Papers — Faz 9)
CREATE TABLE IF NOT EXISTS project_papers (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    screening_status TEXT NOT NULL DEFAULT 'unscreened'
        CHECK (screening_status IN ('unscreened', 'included', 'excluded', 'maybe')),
    screening_note TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, paper_id)
);

-- 15. PDF Sayfa Notları ve Vurgular (Paper Notes — Faz 12)
CREATE TABLE IF NOT EXISTS paper_notes (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    quote_text TEXT,
    note_text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'amber'
        CHECK (color IN ('amber', 'sage', 'sky', 'rose')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- İndeksler
CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_citation_key ON papers(citation_key) WHERE citation_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_external_references_doi ON external_references(doi);
CREATE INDEX IF NOT EXISTS idx_external_references_matched ON external_references(matched_paper_id);
CREATE INDEX IF NOT EXISTS idx_project_papers_project ON project_papers(project_id);
CREATE INDEX IF NOT EXISTS idx_project_papers_paper ON project_papers(paper_id);
CREATE INDEX IF NOT EXISTS idx_project_papers_screening ON project_papers(project_id, screening_status);
CREATE INDEX IF NOT EXISTS idx_paper_notes_paper_page ON paper_notes(paper_id, page_number);
CREATE INDEX IF NOT EXISTS idx_drafts_project ON drafts(project_id);
CREATE INDEX IF NOT EXISTS idx_papers_status ON papers(ingestion_status);
CREATE INDEX IF NOT EXISTS idx_papers_year ON papers(year);
CREATE INDEX IF NOT EXISTS idx_claims_paper ON claims(paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_variables_paper ON paper_variables(paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_variables_var ON paper_variables(variable_id);
CREATE INDEX IF NOT EXISTS idx_relationships_pair ON relationships(source_variable_id, target_variable_id);
CREATE INDEX IF NOT EXISTS idx_relationships_paper ON relationships(paper_id);
CREATE INDEX IF NOT EXISTS idx_scales_paper ON scales(paper_id);
CREATE INDEX IF NOT EXISTS idx_scales_variable ON scales(variable_id);
CREATE INDEX IF NOT EXISTS idx_scales_alpha ON scales(cronbach_alpha);
CREATE INDEX IF NOT EXISTS idx_audit_results_draft_hash ON audit_results(draft_id, paragraph_hash);
CREATE INDEX IF NOT EXISTS idx_audit_findings_result ON audit_findings(audit_result_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status ON ingestion_jobs(status);

-- Tam Metin Arama (FTS5)
CREATE VIRTUAL TABLE IF NOT EXISTS papers_fts USING fts5(
    paper_id UNINDEXED,
    title,
    abstract,
    sample_population,
    study_context
);

CREATE VIRTUAL TABLE IF NOT EXISTS claims_fts USING fts5(
    claim_id UNINDEXED,
    paper_id UNINDEXED,
    claim_text,
    quote_snippet
);
```

---

## 3. Bölüm B — LanceDB Vektör Tablo Şemaları

LanceDB yerel dizini: `$RESEARCH_IDE_DATA_DIR/lancedb/` (varsayılan işletim sistemi uygulama veri dizini: macOS `~/Library/Application Support/academic-research-ide/lancedb/`, Windows `%APPDATA%\academic-research-ide\lancedb\`, Linux `$XDG_DATA_HOME/academic-research-ide/lancedb/` veya `~/.local/share/academic-research-ide/lancedb/`)  
Varsayılan gömme (embedding) boyutu: `384` (örn. `BAAI/bge-small-en-v1.5` veya `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`). Boyut, çalışma zamanı yapılandırmasından okunur ve koleksiyon meta verisinde doğrulanır.

### 3.1 `paper_chunks` Tablosu
| Alan Adı | Tip | Açıklama |
|---|---|---|
| `chunk_id` | `string` | Benzersiz parça kimliği (UUIDv4) |
| `paper_id` | `string` | İlişkili `papers.id` |
| `page_number` | `int32` | 1-tabanlı kaynak PDF sayfa numarası |
| `section_name` | `string` | Başlık / bölüm adı (yoksa `""`) |
| `chunk_index` | `int32` | Sayfa içi/makale içi sıra numarası |
| `text` | `string` | Parçanın ham metni |
| `vector` | `float32[384]` | Normalize edilmiş gömme vektörü |

### 3.2 `style_chunks` Tablosu
| Alan Adı | Tip | Açıklama |
|---|---|---|
| `chunk_id` | `string` | Benzersiz stil parçası kimliği (UUIDv4) |
| `style_profile_id` | `string` | İlişkili `style_profiles.id` |
| `source_file` | `string` | Kullanıcının yüklediği referans dosya adı |
| `text` | `string` | Örnek akademik paragraf metni |
| `vector` | `float32[384]` | Normalize edilmiş gömme vektörü |

---

## 4. Bölüm C — Python Pydantic v2 Modelleri (`backend/app/models/schemas.py` Referansı)

```python
from __future__ import annotations

from enum import StrEnum
from typing import Any, Generic, TypeVar
from pydantic import BaseModel, ConfigDict, Field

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


class ContractModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


# --- Çekirdek Alan Modelleri (Core Domain Models) ---


class PaperCreate(ContractModel):
    file_path: str


class Paper(ContractModel):
    id: str
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    journal: str | None = None
    doi: str | None = None
    citation_key: str | None = None
    abstract: str | None = None
    language: str = "en"
    file_path: str
    file_hash_sha256: str
    page_count: int
    sample_size: int | None = None
    sample_population: str | None = None
    sampling_method: str | None = None
    study_context: str | None = None
    statistical_methods: list[str] = Field(default_factory=list)
    research_design: str | None = None
    ingestion_status: IngestionStatus
    ingestion_error: str | None = None
    created_at: str
    updated_at: str


class Claim(ContractModel):
    id: str
    paper_id: str
    claim_text: str
    claim_type: ClaimType
    page_number: int = Field(ge=1)
    section_name: str | None = None
    quote_snippet: str | None = None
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
    confidence_score: float = Field(ge=0.0, le=1.0)
    created_at: str


class Scale(ContractModel):
    id: str
    paper_id: str
    variable_id: str | None = None
    name: str
    original_authors: str | None = None
    original_year: int | None = None
    item_count: int | None = Field(default=None, gt=0)
    cronbach_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    composite_reliability: float | None = Field(default=None, ge=0.0, le=1.0)
    ave: float | None = Field(default=None, ge=0.0, le=1.0)
    response_format: str | None = None
    language: str | None = None
    sample_size_override: int | None = Field(default=None, ge=0)
    adaptation_notes: str | None = None
    page_number: int = Field(ge=1)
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


class ExtractedMetadata(ContractModel):
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    journal: str | None = None
    doi: str | None = None
    abstract: str | None = None
    language: str = "en"


class ExtractedSampleProfile(ContractModel):
    sample_size: int | None = Field(default=None, ge=0)
    sample_population: str | None = None
    sampling_method: str | None = None
    study_context: str | None = None
    statistical_methods: list[str] = Field(default_factory=list)
    research_design: str | None = None


class ExtractedVariable(ContractModel):
    name: str
    role: VariableRole
    definition: str | None = None
    page_number: int | None = Field(default=None, ge=1)


class ExtractedRelationship(ContractModel):
    source_variable: str
    target_variable: str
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


class ExtractedScale(ContractModel):
    variable_name: str | None = None
    name: str
    original_authors: str | None = None
    original_year: int | None = None
    item_count: int | None = Field(default=None, gt=0)
    cronbach_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    composite_reliability: float | None = Field(default=None, ge=0.0, le=1.0)
    ave: float | None = Field(default=None, ge=0.0, le=1.0)
    response_format: str | None = None
    language: str | None = None
    sample_size_override: int | None = Field(default=None, ge=0)
    adaptation_notes: str | None = None
    page_number: int = Field(ge=1)


class ExtractedClaim(ContractModel):
    claim_text: str
    claim_type: ClaimType
    page_number: int = Field(ge=1)
    section_name: str | None = None
    quote_snippet: str | None = None
    confidence_score: float = Field(default=0.8, ge=0.0, le=1.0)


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
    page_number: int
    quote_snippet: str | None = None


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
    page_number: int


class ScaleMatrixFilter(ContractModel):
    search: str | None = None
    variable_id: str | None = None
    min_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    max_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    min_sample_size: int | None = Field(default=None, ge=0)
    statistical_method: str | None = None
    year_from: int | None = None
    year_to: int | None = None
    sort_by: str = "year"
    sort_dir: str = "desc"
    limit: int = Field(default=50, ge=1, le=500)
    offset: int = Field(default=0, ge=0)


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
    locale: Literal["en", "tr"] | None = None


class StyleExtractRequest(ContractModel):
    name: str = Field(min_length=1)
    file_paths: list[str] = Field(default_factory=list)
    raw_texts: list[str] = Field(default_factory=list)
    set_active: bool = True
    locale: Literal["en", "tr"] | None = None


# --- Faz 7: Atıf / Kaynakça Modelleri ---


class ExternalReference(ContractModel):
    id: str
    citation_key: str
    entry_type: str = "article"
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    journal: str | None = None
    doi: str | None = None
    url: str | None = None
    source_format: str
    raw_entry: str | None = None
    matched_paper_id: str | None = None
    created_at: str
    updated_at: str


class CitationSuggestion(ContractModel):
    paper_id: str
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
    status: str  # "imported" | "matched" | "skipped"
    matched_paper_id: str | None = None


class CitationImportResult(ContractModel):
    total_entries: int
    imported: int
    matched: int
    skipped: int
    items: list[CitationImportItem] = Field(default_factory=list)


class CitationImportRequest(ContractModel):
    content: str = Field(min_length=1)
    format: Literal["bibtex", "ris"] | None = None


class BibliographyRequest(ContractModel):
    citation_style: str | None = None


class BibliographyEntry(ContractModel):
    citation_key: str
    formatted_reference: str
    source: str  # "paper" | "external_reference"
    paper_id: str | None = None
    external_reference_id: str | None = None


class BibliographyResponse(ContractModel):
    draft_id: str
    citation_style: str
    entries: list[BibliographyEntry] = Field(default_factory=list)
    unresolved_keys: list[str] = Field(default_factory=list)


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
```

---

## 5. Bölüm D — TypeScript Arayüzleri (`src/types/contracts.ts` Referansı)

Aşağıdaki TypeScript tanımları Bölüm C'deki Pydantic modelleriyle **1'e 1** eşleşir.

```typescript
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
  page_number: number;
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
  page_number: number;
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

export type UiLocale = "en" | "tr";

export interface AuditParagraphRequest {
  paragraph_index: number;
  paragraph_text: string;
  style_profile_id?: string | null;
  force_refresh?: boolean;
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
  sqlite_ok: boolean;
  lancedb_ok: boolean;
  active_llm_provider: string;
  active_llm_model: string;
}

export interface ConfigResponse {
  llm_provider: string;
  llm_model: string;
  llm_base_url: string;
  embedding_provider: string;
  embedding_base_url: string | null;
  embedding_model: string;
  embedding_dim: number;
  ui_locale: UiLocale;
  has_api_key: boolean;
  llm_api_key_masked: string;
}

export interface ConfigPatchRequest {
  llm_provider?: string | null;
  llm_model?: string | null;
  llm_base_url?: string | null;
  llm_api_key?: string | null;
  embedding_provider?: string | null;
  embedding_base_url?: string | null;
  embedding_model?: string | null;
  embedding_dim?: number | null;
  ui_locale?: UiLocale | null;
}

export interface ConnectionTestRequest {
  llm_provider?: string | null;
  llm_base_url?: string | null;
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

export interface IngestPathsRequest {
  file_paths: string[];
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
}

export interface DraftUpdateRequest {
  title?: string | null;
  content_markdown?: string | null;
  style_profile_id?: string | null;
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
  items: CitationImportItem[];
}

export interface CitationImportRequest {
  content: string;
  format?: "bibtex" | "ris" | null;
}

export interface BibliographyRequest {
  citation_style?: string | null;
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
```

---

## 6. Bölüm E — FastAPI Endpoint Sözleşmeleri (`/api/v1`)

### 6.1 Sistem ve Yapılandırma
| Metot | Yol | İstek | Yanıt | Açıklama |
|---|---|---|---|---|
| `GET` | `/api/v1/health` | — | `HealthResponse` | SQLite, LanceDB ve aktif LLM sağlık durumu |
| `GET` | `/api/v1/config` | — | `{ llm_provider, llm_model, llm_base_url, embedding_provider, embedding_base_url, embedding_model, embedding_dim, ui_locale, has_api_key, llm_api_key_masked }` | Yerel/API model ayarları ve arayüz dili (`en` \| `tr`) |
| `PATCH` | `/api/v1/config` | Kısmi config JSON (`llm_api_key`, `ui_locale` dahil) | Güncel `ConfigResponse` | LLM/embedding sağlayıcı, model, API key ve `ui_locale` güncelleme |
| `POST` | `/api/v1/config/test` | `ConnectionTestRequest` (opsiyonel) | `ConnectionTestResponse` | LLM uç noktasını canlı sınar, gecikmeyi ve algılanan modelleri döner |

### 6.2 Ingestion & Makale Havuzu
| Metot | Yol | İstek | Yanıt | Açıklama |
|---|---|---|---|---|
| `POST` | `/api/v1/papers/ingest` | `{ file_paths: string[] }` veya `multipart/form-data` (`files`) | `IngestionJob[]` (`202 Accepted`) | Tekli veya toplu PDF alımını kuyruğa alır; SHA-256 tekilliği kontrol eder |
| `GET` | `/api/v1/jobs/{job_id}` | — | `IngestionJob` | İşlem durumu ve ilerleme yüzdesi |
| `GET` | `/api/v1/jobs/{job_id}/stream` | — | `text/event-stream` (SSE `IngestionJob` eventleri) | Gerçek zamanlı pipeline aşama yayını |
| `GET` | `/api/v1/papers` | Query: `status`, `search`, `limit`, `offset` | `PaginatedResponse[Paper]` | Makale havuzu listesi |
| `GET` | `/api/v1/papers/{paper_id}` | — | `{ paper: Paper, variables: PaperVariable[], relationships: Relationship[], scales: Scale[], claims: Claim[] }` | Makale tam detayı (Faz 6 grounding alanlarıyla) |
| `GET` | `/api/v1/papers/{paper_id}/file` | — | `application/pdf` (`FileResponse`) | Yerel PDF dosyasını sunar (dosya eksikse `404 PDF_FILE_MISSING`) |
| `GET` | `/api/v1/papers/{paper_id}/page-render` | Query: `page=N`, `quote` (ops.), `zoom` (0.75–3.5) | `PdfPageRenderResponse` (`image_data_url`, `highlights`, `page_text`, `match_found`) | Belirtilen PDF sayfasını PNG ve normalize alıntı vurgularıyla döner |
| `DELETE` | `/api/v1/papers/{paper_id}` | — | `{ deleted: true, paper_id: string }` | SQLite cascade + LanceDB chunk temizliği |
| `POST` | `/api/v1/papers/{paper_id}/reprocess` | — | `IngestionJob` (`202 Accepted`) | Makaleyi yeniden ayrıştırır |

### 6.3 Sekme 1 — Kavram, Boşluk & Çelişki Haritası
| Metot | Yol | İstek / Query | Yanıt | Açıklama |
|---|---|---|---|---|
| `GET` | `/api/v1/graph` | `min_paper_count`, `direction`, `year_from`, `year_to`, `variable_ids`, `locale` | `GraphResponse` | Düğüm, kenar, araştırma boşluğu ve çelişki kümelerini döner |
| `GET` | `/api/v1/graph/gaps` | `limit`, `min_gap_score`, `locale` | `ResearchGap[]` | Yüksek ortak-komşulu ancak doğrudan çalışılmamış çiftler |
| `GET` | `/api/v1/graph/contradictions` | `edge_key` (opsiyonel) | `ContradictionCluster[]` | Zıt yönlü bulguları makale + sayfa referansıyla yan yana döner |
| `POST` | `/api/v1/variables/merge` | `{ source_variable_ids: string[], target_variable_id: string }` | `Variable` | Yinelenen değişkenleri tek kanonik değişkende birleştirir |

### 6.4 Sekme 2 — Ölçek & Yöntem Matrisi
| Metot | Yol | İstek / Query | Yanıt | Açıklama |
|---|---|---|---|---|
| `GET` | `/api/v1/matrix/scales` | `ScaleMatrixFilter` query parametreleri (`grounding_status` dahil) | `ScaleMatrixResponse` | Filtrelenebilir, sıralanabilir ölçek, doğrulama ve yöntem tablosu |
| `GET` | `/api/v1/matrix/methods` | — | `Array<{ method: string, count: number }>` | Filtre açılır menüsü için tekil istatistiksel yöntem sayımları |
| `GET` | `/api/v1/matrix/export` | `format=csv\|json`, `locale=en\|tr`, `grounding_status` + `ScaleMatrixFilter` | İndirilebilir `text/csv` veya `application/json` | Matris dışa aktarımı (CSV sütun başlıkları `locale` ile yerelleştirilir) |

### 6.5 Sekme 3 — Taslak, Stil Profili & Kanıt/Çelişki Denetçisi
| Metot | Yol | İstek | Yanıt | Açıklama |
|---|---|---|---|---|
| `GET` | `/api/v1/style-profiles` | — | `StyleProfile[]` | Kayıtlı stil profillerini listeler |
| `POST` | `/api/v1/style-profiles/extract` | `StyleExtractRequest` | `StyleProfile` | Kullanıcının geçmiş metinlerinden stil profili çıkarır ve `style_chunks` indeksler |
| `PATCH` | `/api/v1/style-profiles/{profile_id}/activate` | — | `StyleProfile` | Belirtilen stil profilini aktif hale getirir |
| `GET` | `/api/v1/drafts` | — | `Draft[]` | Taslak listesi |
| `POST` | `/api/v1/drafts` | `{ title: string, content_markdown?: string, style_profile_id?: string | null }` | `Draft` | Yeni taslak oluşturur |
| `GET` | `/api/v1/drafts/{draft_id}` | — | `Draft` | Taslak detayı |
| `PUT` | `/api/v1/drafts/{draft_id}` | `{ title?: string, content_markdown?: string, style_profile_id?: string | null }` | `Draft` | Taslak içeriğini kaydeder |
| `DELETE` | `/api/v1/drafts/{draft_id}` | — | `{ deleted: true, draft_id: string }` | Taslağı siler |
| `GET` | `/api/v1/drafts/{draft_id}/audits` | — | `AuditResult[]` | Taslağa ait kayıtlı son paragraf denetim sonuçlarını bulgularıyla döner |
| `POST` | `/api/v1/drafts/{draft_id}/audit` | `AuditParagraphRequest` | `AuditResult` | Paragrafı yerel makale havuzu (SQLite + LanceDB) ve stil profiliyle denetler |
| `PATCH` | `/api/v1/audit-findings/{finding_id}/dismiss` | `{ is_dismissed: boolean }` | `AuditFinding` | Kullanıcı tarafından denetim bulgusunu kapatır/açar |

### 6.6 Standart Hata Zarfı (Error Envelope)
Tüm `400`, `404`, `409`, `422`, `500`, `501`, `503` yanıtları şu zarfla döner:
```json
{
  "error_code": "PAPER_PARSE_FAILED",
  "message": "PDF metni çıkarılamadı veya dosya bozuk.",
  "details": { "file_path": "/path/to/paper.pdf" },
  "request_id": "req-uuid"
}
```

### 6.7 Faz 7 — Atıf, BibTeX/RIS İçe-Dışa Aktarım & Kaynakça
| Metot | Yol | İstek / Query | Yanıt | Açıklama |
|---|---|---|---|---|
| `GET` | `/api/v1/citations/search` | `q` (boş = tümü), `limit` (1–50, vars. 10) | `CitationSuggestion[]` | `@` otomatik tamamlama için makale havuzu atıf önerileri (`citation_key` + APA satır içi etiket) |
| `GET` | `/api/v1/citations/export` | `format=bibtex\|ris`, `paper_ids` (opsiyonel, çoklu) | İndirilebilir `application/x-bibtex` veya `application/x-research-info-systems` | Makale havuzunu BibTeX/RIS olarak dışa aktarır |
| `POST` | `/api/v1/citations/import` | multipart `file` (.bib/.ris) veya JSON `CitationImportRequest` | `CitationImportResult` | BibTeX/RIS kayıtlarını `external_references` tablosuna aktarır; DOI → normalize başlık eşleşmesiyle mevcut makalelere bağlar |
| `GET` | `/api/v1/references` | — | `ExternalReference[]` | İçe aktarılmış referans listesi |
| `DELETE` | `/api/v1/references/{reference_id}` | — | `{ deleted: true, reference_id: string }` | İçe aktarılmış referansı siler |
| `POST` | `/api/v1/drafts/{draft_id}/bibliography` | `BibliographyRequest` (`citation_style` opsiyonel; varsayılan aktif stil profili veya `"APA 7"`) | `BibliographyResponse` | Taslak markdown'ındaki `[@key]` işaretlerini tarar, makale havuzu + `external_references` üzerinden alfabetik sıralı biçimlendirilmiş kaynakça üretir |

---

## 7. Bölüm F — Tauri v2 IPC ve Standalone Sidecar Sözleşmesi

### 7.1 Tauri Komutları (`src-tauri/src/lib.rs`)
| Komut | Dönüş Tipi | Açıklama |
|---|---|---|
| `get_backend_url` | `String` | Dinamik veya tercih edilen `http://127.0.0.1:<port>/api/v1` adresi |
| `get_backend_diagnostics` | `BackendDiagnostics` | Sidecar çalışma modu, durum, son hata, `data_dir`, PID ve sınırlı stdout/stderr günlükleri |
| `restart_backend` | `BackendDiagnostics` | Çalışan sidecar sürecini temiz sonlandırıp yeni portta yeniden başlatır |

```ts
export type BackendSidecarMode = "bundled_sidecar" | "dev_python" | "external";
export type BackendSidecarStatus = "starting" | "running" | "failed" | "stopped";

export interface BackendDiagnostics {
  base_url: string;
  mode: BackendSidecarMode;
  status: BackendSidecarStatus;
  last_error: string | null;
  data_dir: string;
  logs: string[];
  pid: number | null;
}
```

### 7.2 PyInstaller Sidecar Adlandırma ve Ortam Kuralı
- **Tauri `externalBin` yolu (`src-tauri/tauri.conf.json`):** `["binaries/research-ide-backend"]`
- **Derlenen hedef ikili yolları (`src-tauri/binaries/`, `.gitignore` kapsamında):**
  - macOS Apple Silicon: `research-ide-backend-aarch64-apple-darwin`
  - macOS Intel: `research-ide-backend-x86_64-apple-darwin`
  - Linux x86_64: `research-ide-backend-x86_64-unknown-linux-gnu`
  - Windows x86_64: `research-ide-backend-x86_64-pc-windows-msvc.exe`
- **Ortam değişkenleri:** `RESEARCH_IDE_DATA_DIR=<app_data_dir()>`, `RESEARCH_IDE_API_HOST=127.0.0.1`, `RESEARCH_IDE_API_PORT=<port>`, `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`.

---

## 8. Bölüm G — Grounding Check & Split-View PDF Reader Sözleşmesi (Faz 6)

```ts
export type GroundingStatus = "verified" | "partial" | "unverified";

export interface PdfHighlightBox {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
  w: number; // 0..1 relative width
  h: number; // 0..1 relative height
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
```
- `Claim`, `Relationship`, `Scale`, `ContradictionPaperSide` ve `ScaleMatrixRow` modelleri `grounding_status`, `grounding_score` (`0.0–1.0`) ve `grounding_note` (`exact_quote_match`, `high_similarity_quote_match`, `partial_quote_match`, `quote_found_on_other_page:<N>`, `quote_not_found_on_page`, `missing_quote_snippet`, `no_quote_anchor_matched`, `scale_name_matched_on_page`, `partial_scale_match`, `scale_not_found_on_page`, `page_out_of_range`) alanlarını taşır; `Scale`, `ExtractedScale` ve `ScaleMatrixRow` ek olarak opsiyonel `quote_snippet` alanı destekler.

---

## 9. Bölüm H — Atıf Anahtarı, Satır İçi İşaret ve Kaynakça Sözleşmesi (Faz 7)

1. **`citation_key` formatı:** ASCII-katlanmış, küçük harf, boşluksuz: ilk yazar soyadı + yıl (`smith2020`). Çakışmada alfabetik sonek (`smith2020a`, `smith2020b`). Yıl yoksa `nd` (`smithnd`); yazar yoksa başlığın ilk anlamlı sözcüğü (`transform2020`). Anahtar ingestion tamamlanırken `papers.citation_key` sütununa kalıcı yazılır; eski veritabanları idempotent göçle geri doldurulur.
2. **Satır içi atıf işareti (inline token):** Taslak markdown içinde `[@citation_key]`, çoklu `[@key1; @key2]`, opsiyonel sayfa `[@key, p. 45]`. `@` otomatik tamamlama yalnızca bu biçimi ekler; serbest metin `@` kullanımı bozulmaz.
3. **Kaynakça üretimi:** `BibliographyResponse.entries` alfabetik (yazar soyadı, ardından yıl) sıralıdır; `unresolved_keys` hiçbir makale veya referansla eşleşmeyen anahtarları aynen raporlar — asla uydurma kaynakça girdisi üretilmez.
4. **BibTeX/RIS içe aktarım eşleşme sırası:** (1) normalize DOI, (2) normalize başlık. Eşleşen kayıt `matched_paper_id` ile bağlanır; eşleşmeyen kayıt `external_references` satırı olarak saklanır ve kaynakça üretiminde `source="external_reference"` olarak yer alır.

---

## 10. Bölüm I — Projeler, PRISMA Eleme, Satır İçi Düzenleme & DOI/OpenAlex Sözleşmesi (Faz 9)

- **Proje Yönetimi (`backend/app/api/projects.py`):**
  - `GET /projects` → `list[Project]` (proje başı toplam ve PRISMA sayaçlarıyla)
  - `POST /projects` (201) → `Project`
  - `PATCH /projects/{project_id}` → `Project`
  - `DELETE /projects/{project_id}` → `ProjectDeleteResponse` (makaleler tam havuzda korunur; `drafts.project_id` NULL olur)
  - `POST /projects/{project_id}/papers/{paper_id}` (201) → `ProjectPaperMembership`
  - `DELETE /projects/{project_id}/papers/{paper_id}` → `ProjectPaperRemoveResponse`
  - `PATCH /projects/{project_id}/papers/{paper_id}/screening` → `ProjectPaperMembership` (`unscreened | included | excluded | maybe` + `screening_note`)
  - `GET /projects/{project_id}/prisma` → `ProjectPrismaSummary` (PRISMA 2020 akış sayıları + dışlama nedenleri dağılımı)
- **Proje Kapsamlama (Scoping):** `GET /papers`, `POST /papers/ingest`, `GET /graph`, `GET /graph/gaps`, `GET /graph/contradictions`, `GET /matrix/scales`, `GET /matrix/methods`, `GET /matrix/export` ve `GET/POST/PUT /drafts` opsiyonel `project_id` parametresini destekler; aktif proje içinde `'excluded'` işaretlenen makaleler Grafik ve Ölçek Matrisinden dışlanır.
- **İnsan Döngülü Satır İçi Düzenleme (`backend/app/api/papers.py`):**
  - `PATCH /papers/{paper_id}` → `Paper` (`papers_fts` senkronizasyonu dahil)
  - `PATCH /scales/{scale_id}` → `Scale` (`mark_verified=true` ise `grounding_status="verified"`, `grounding_score=1.0`)
  - `PATCH /relationships/{relationship_id}` → `Relationship` (`mark_verified=true` ise `grounding_status="verified"`, `grounding_score=1.0`)
- **CrossRef / OpenAlex Meta Veri Zenginleştirme (`backend/app/services/metadata_service.py`):**
  - `POST /papers/{paper_id}/enrich-metadata` → `MetadataEnrichResponse` (önce DOI, yoksa başlık benzerliği `>= 0.80`; yalnızca eksik alanları doldurur; ağ yoksa `source="none"` döner)
  - `POST /references/lookup-doi` (201) → `DoiLookupResponse` (CrossRef → OpenAlex yedeği; `external_references` kaydı oluşturur veya mevcut olanı döner).

---

## 11. Bölüm J — Kanıtlı Literatür Q&A, Derin Denetçi, Stil Uyumlu Yeniden Yazım & Hipotez Önerici (Faz 10)

- **Havuzuna Sor / Kanıtlı Q&A (`backend/app/api/assistant.py`, `qa_service.py`):**
  - `POST /qa/ask` (`QAAskRequest` → `QAAnswerResponse`): `claims_fts`, `relationships` ve `paper_chunks` (LanceDB) kaynaklarını proje kapsamına (`screening_status != 'excluded'`) göre hibrit arar; `citations` dizisi gerçek `paper_id` + `page_number` içerir. `use_llm=true` iken LLM yanıt veremezse deterministik çıkarımsal senteze (`mode_used="extractive_fallback"`) düşer.
- **İki Kademeli Derin Denetçi & Stil Uyumlu Yeniden Yazım (`backend/app/api/drafts.py`, `critic_service.py`):**
  - `POST /drafts/{draft_id}/audit` artık `mode: "fast" | "deep"` kabul eder; `"deep"` modunda ikinci aşama LLM eleştirisi çalışır ve halüsinasyon `related_paper_id` değerleri havuz doğrulamasıyla elenir.
  - `POST /drafts/{draft_id}/rewrite` (`RewriteParagraphRequest` → `RewriteParagraphResponse`): `style_profiles` ve LanceDB `style_chunks` örneklerini kullanarak paragrafı kullanıcının akademik üslubuna uygun revize eder (`[@key]` atıf tokenlarını korur); LLM yoksa deterministik kesinlik-yumuşatma (`rule_fallback`) uygular.
- **Araştırma Boşluğu → Hipotez & Ölçek Önericisi (`backend/app/api/graph.py`, `hypothesis_service.py`):**
  - `POST /graph/gaps/propose` (`GapProposalRequest` → `GapProposalResponse`): İki değişken arasındaki ortak komşu aracıları, havuzdaki geçerli ölçekleri (`Cronbach α` sıralı) ve gözlemlenen yöntemleri temel alarak araştırma soruları, test edilebilir hipotezler (`H1`, `H2`, `H3`) ve yöntem önerisi döner.

---

## 12. Bölüm K — Nöron Haritası, Edge Forest Plot Meta-Analiz & Genel Bakış Dashboard (Faz 11)

- **Nöron Haritası (`backend/app/api/analytics.py`, `analytics_service.py`, `VectorStore.compute_paper_centroids`):**
  - `GET /graph/neural-map` (`project_id`, `include_claims`, `semantic_threshold`, `max_papers`, `locale`) → `NeuralMapResponse`: `var:*` (kavram), `paper:*` (makale) ve `claim:*` (çekirdek bulgu) nöronlarını + `causal`, `mentions`, `supports_claim` ve LanceDB makale centroid kosinüs yakınlığından türetilen `semantic_bridge` sinapslarını döner.
- **Seçili İlişki Forest Plot Meta-Analizi:**
  - `GET /graph/meta-analysis` (`edge_key`, `project_id`) → `EdgeMetaAnalysisResponse`: `effect_size` ve `sample_size` bulunan ampirik bulgular üzerinde Fisher/d-varyans ağırlıklı sabit-etkili birleştirilmiş etki (`pooled_effect`), `%95 CI` (`ci_low`, `ci_high`) ve heterojenlik istatistikleri (`heterogeneity_q`, `heterogeneity_i2`) hesaplar; farklı etki metrikleri bir aradaysa `mixed_metrics_warning=true` bayrağı işaretler.
- **Genel Bakış Dashboard Analitiği:**
  - `GET /analytics/overview` (`project_id`, `locale`) → `OverviewAnalyticsResponse`: Makale/kavram/ilişki/ölçek/deneyimli kanıt sayıları, yayın yılı dağılımı, en sık kullanılan yöntemler, en yüksek dereceli kavramlar ve ilk 5 araştırma boşluğunu döner.

---

## 13. Bölüm L — Çoklu Atıf Stilleri, Yayın Dışa Aktarımı, PDF Arama/Notlar & İzleme Klasörü (Faz 12)

- **Çoklu Atıf Stilleri (`backend/app/pipeline/citation_utils.py`, `citation_service.py`):**
  - `POST /drafts/{draft_id}/bibliography` şimdi `apa7`, `ieee`, `chicago`, `mla` ve `vancouver` biçimlerini destekler (`ieee`/`vancouver` geçiş sırası numaralı, `apa7`/`chicago`/`mla` alfabetik).
- **Taslak Yayın Dışa Aktarımı (`backend/app/services/export_service.py`, `api/drafts.py`):**
  - `GET /drafts/{draft_id}/export?format=docx|latex|latex_zip&style=...`: Standart kütüphane OOXML `.docx`, derlenebilir `.tex` (`\cite{...}` + `\bibliographystyle{...}`) veya `.tex` + `references.bib` ZIP arşivi üretir.
- **PDF Tam Metin Arama, Sayfa Notları & İzleme Klasörü (`backend/app/api/papers.py`, `db/sqlite.py`):**
  - `GET /papers/{paper_id}/search?q=...` → `PdfSearchResponse`: Tüm sayfalarda bağlamsal snippet ve normalize kutu koordinatları döner.
  - `GET/POST /papers/{paper_id}/notes` ve `PATCH/DELETE /notes/{note_id}` → `paper_notes` tablosunda sayfa bazlı kalıcı not/alıntı CRUD işlemleri.
  - `POST /papers/scan-watch-folder` (`WatchFolderScanRequest` → `WatchFolderScanResponse`): Belirtilen veya ayarlardaki yerel klasördeki PDF dosyalarını tarar, SHA-256 ile mevcut olanları atlar ve yenileri kuyruğa alır.
- **Uzun PDF Parçalı Çıkarım (`backend/app/pipeline/llm_extractor.py`):**
  - `split_document_into_windows()` ve `merge_extraction_payloads()` karakter/sayfa eşiğini aşan uzun PDF'leri örtüşen pencere gruplarına bölüp sonuçları tekilleştirerek birleştirir.

---

## 14. Bölüm M — Sıfır-Terminal Kurulum Sihirbazı, Ollama İndirme, AI'sız Kütüphane Modu & Demo Çalışma Alanı (Faz 13 / `v0.7.0`)

- **Yapılandırma & Güvenli Varsayılanlar (`backend/app/core/config.py`, `models/schemas.py`, `pipeline/worker.py`):**
  - `Settings.embedding_provider` varsayılanı `"local_hash"` olarak ayarlandı; harici gömme uç noktası başarısız olursa `LocalHashEmbedder` yedeğine otomatik düşülerek PDF alımının %80 aşamasında çökmesi engellendi.
  - `ConfigResponse` / `ConfigPatchRequest` şemalarına `ai_mode: "ai" | "library_only"` ve `onboarding_completed: bool` eklendi. `ai_mode="library_only"` iken `IngestionManager` LLM çağırmadan `build_library_only_payload()` ile PDF'i `partial` durumuna ve geçerli `citation_key` ile LanceDB'ye kaydeder.
- **Ollama Yardımcı & Tek Tık Demo Uçları (`backend/app/api/system.py`, `services/demo_service.py`):**
  - `GET /system/ollama-status`: Yerel Ollama erişilebilirliğini ve kurulu modelleri döner (`running=False` güvenli hatasız yanıt).
  - `POST /system/ollama-pull`: Ollama model indirme ilerlemesini SSE (`OllamaPullProgress`) olarak yayınlar.
  - `POST /system/seed-demo`: 3 çok sayfalı sentetik akademik PDF + proje + çelişki + boşluk + ölçek + başlangıç taslağını idempotent olarak oluşturur (`DemoSeedResponse`).

---

## 15. Bölüm N — Arka Plan İzleme Klasörü, Doğal OS Seçiciler & Taşınabilir ZIP Yedekleme (`v0.8.0`)

- **Arka Plan İzleme Klasörü (`backend/app/services/watch_service.py`, `api/system.py`, `core/config.py`):**
  - `ConfigResponse` / `ConfigPatchRequest` şemalarına `watch_folder_interval_sec: int` (5–3600 sn, varsayılan 30) eklendi.
  - `WatchFolderService` uygulama yaşam döngüsünde arka plan taraması çalıştırır, SHA-256 ve aktif kuyruk yolları (`list_active_job_paths`) ile yinelenen alımı engeller ve ayar değişikliklerinde anında uyanır (`notify_config_changed`).
  - `GET /system/watch-status` → `WatchFolderStatusResponse`.
- **Taşınabilir Çalışma Alanı Yedekleme & Geri Yükleme (`backend/app/services/backup_service.py`, `api/system.py`):**
  - `GET /system/backup/summary` → `BackupSummaryResponse` (makale/proje/taslak/PDF sayıları ve toplam boyut).
  - `GET /system/backup` → `sqlite3.Connection.backup()` ile WAL-güvenli anlık kopya, `pdfs/`, `lancedb/`, API anahtarsız `config.json` ve `manifest.json` içeren `.zip` arşivi indirir.
  - `POST /system/restore` → Zip-Slip/sembolik bağ kontrolü + `PRAGMA integrity_check` doğrulaması sonrası veritabanı/PDF/vektör dizinini geri yükler ve farklı makineler arasında taşınabilmesi için `papers.file_path` yollarını yeni `pdfs/` dizinine günceller (`BackupRestoreResponse`).
- **Doğal OS Dosya & Klasör Seçicileri (`src-tauri/src/lib.rs`, `src/utils/nativeDialog.ts`):**
  - `pick_folder`, `pick_pdf_files` ve `pick_backup_file` Tauri komutları ek harici Rust paketi olmadan macOS (`osascript`), Windows (`PowerShell`) ve Linux (`zenity`/`kdialog`) üzerinde çalışır.

---

## 16. Bölüm O — Taranmış PDF OCR/Yedeği, Zotero Bağlı PDF Aktarımı & UX İyileştirmeleri (`v0.9.0`)

- **Taranmış PDF Desteği (`backend/app/pipeline/pdf_extractor.py`, `worker.py`, `api/papers.py`, `IngestionSidebar.tsx`):**
  - `extract_pdf(..., allow_scanned=False)`: Gömülü metni < 50 karakter olan görsel ağırlıklı PDF'lerde sistemde `tesseract` varsa otomatik OCR dener (`_try_ocr_with_tesseract`). OCR yoksa ve `allow_scanned=true` (veya `ai_mode="library_only"`) ise PDF reddedilmez; sayfa okuyucu + manuel sayfa notları için `partial` durumunda ve `citation_key` ile kütüphaneye kaydedilir.
  - `IngestPathsRequest` ve multipart `/papers/ingest` `allow_scanned` alanını kabul eder.
- **Zotero Bağlı Yerel PDF Göçü (`backend/app/services/citation_service.py`, `api/citations.py`, `models/schemas.py`):**
  - `extract_linked_pdf_paths()` BibTeX (`file` / `local-url`) ve RIS (`L1` / `L2`) alanlarındaki `Description:Path:Mime` ve `file://` yollarını ayrıştırır.
  - `POST /citations/import` artık `ingest_linked_pdfs` ve `project_id` kabul eder; `CitationImportResult` içine `linked_pdf_paths_found` ve `linked_pdfs_enqueued` alanları eklendi.
- **Kod Bölme, Basitleştirilmiş Açılış & 5 Sn Geri Al (`vite.config.ts`, `App.tsx`, `sidecar.spec`, `ToastContainer.tsx`, `StartupReadinessGate.tsx`, `PdfReaderPanel.tsx`, `DraftCriticTab.tsx`, `IngestionSidebar.tsx`):**
  - Sekmeler ve modallar `React.lazy` + `Suspense` ile bölündü, Vite satıcı yığınları (`manualChunks`) ayrıldı ve `sidecar.spec` ek `excludes` ile küçültüldü.
  - Taslak ve sayfa notu silme işlemlerinde 5.5 sn **Geri Al (Undo)** bildirimi, makale kartından proje etiketine **sürükle-bırak** atama ve `StartupReadinessGate` ilerleme çubuğu + **Tanı Raporunu Kopyala** düğmesi eklendi.

---

## 17. Bölüm P — Çok Platformlu Kurulum Paketleri & Uygulama İçi Güncelleme Denetleyicisi (`v1.0.0 GA`)

- **Güncelleme Denetleyicisi (`backend/app/services/update_service.py`, `api/system.py`, `TopNavBar.tsx`, `SettingsModal.tsx`):**
  - `GET /api/v1/system/update-check` → `UpdateCheckResponse`: GitHub Releases (`ArdaTkn/academic-research-ide`) üzerinden en son etiketi ve platforma uygun (`.dmg` arm64/x64, `.exe`/`.msi`, `.AppImage`/`.deb`) indirme bağlantısını döner; ağ yoksa veya çevrimdışıysa asla 500 üretmez (`checked=False`).
  - `open_external_url` Tauri komutu yalnızca `http://` ve `https://` adreslerine izin vererek sistem tarayıcısını açar (`src-tauri/src/lib.rs`, `src/utils/nativeDialog.ts`).
- **CI & Otomatik Yayın Hattı (`.github/workflows/ci.yml`, `release.yml`, `scripts/smoke_test_sidecar.py`):**
  - `v*` etiketinde 4 hedef (macOS arm64, macOS Intel, Windows x64, Linux x64) için sidecar derleme + smoke testi + Tauri kurulum paketi üretimi otomatize edildi (`ADR-044`).
