-- Supabase PostgreSQL + pgvector schema for Academic Research IDE Web
-- Idempotent: safe to run multiple times in Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS vector;

-- 0. Per-user non-secret preferences (NEVER stores API keys)
CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    ui_locale TEXT NOT NULL DEFAULT 'en' CHECK (ui_locale IN ('en', 'tr')),
    ai_mode TEXT NOT NULL DEFAULT 'ai' CHECK (ai_mode IN ('ai', 'library_only')),
    llm_provider TEXT NOT NULL DEFAULT 'gemini',
    llm_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
    embedding_provider TEXT NOT NULL DEFAULT 'local_hash',
    onboarding_completed INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_completed IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 1. Projects
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT NOT NULL DEFAULT '#935711',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2. Papers
CREATE TABLE IF NOT EXISTS papers (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL DEFAULT '[]',
    year INTEGER CHECK (year IS NULL OR (year >= 1800 AND year <= 2100)),
    journal TEXT,
    doi TEXT,
    citation_key TEXT,
    abstract TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    file_path TEXT NOT NULL,
    file_hash_sha256 TEXT NOT NULL,
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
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
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, file_hash_sha256)
);

-- 3. Project-Paper Membership & PRISMA Screening
CREATE TABLE IF NOT EXISTS project_papers (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    screening_status TEXT NOT NULL DEFAULT 'unscreened'
        CHECK (screening_status IN ('unscreened', 'included', 'excluded', 'maybe')),
    screening_note TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, paper_id)
);

-- 4. Canonical Variables
CREATE TABLE IF NOT EXISTS variables (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    canonical_name TEXT NOT NULL,
    normalized_key TEXT NOT NULL,
    display_label TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    definition TEXT,
    domain_tag TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, canonical_name),
    UNIQUE (user_id, normalized_key)
);

-- 5. Page-Referenced Claims
CREATE TABLE IF NOT EXISTS claims (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 6. Paper-Variable Roles
CREATE TABLE IF NOT EXISTS paper_variables (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    variable_id TEXT NOT NULL REFERENCES variables(id) ON DELETE CASCADE,
    role TEXT NOT NULL
        CHECK (role IN ('independent', 'dependent', 'mediator', 'moderator', 'control', 'outcome')),
    local_name TEXT NOT NULL,
    page_number INTEGER CHECK (page_number IS NULL OR page_number >= 1),
    UNIQUE (paper_id, variable_id, role)
);

-- 7. Variable Relationships
CREATE TABLE IF NOT EXISTS relationships (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 8. Psychometric Scales
CREATE TABLE IF NOT EXISTS scales (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 9. Style Profiles
CREATE TABLE IF NOT EXISTS style_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 10. Markdown Drafts
CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    content_markdown TEXT NOT NULL DEFAULT '',
    style_profile_id TEXT REFERENCES style_profiles(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 11. Paragraph Audit Results
CREATE TABLE IF NOT EXISTS audit_results (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 12. Audit Findings
CREATE TABLE IF NOT EXISTS audit_findings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 13. Ingestion Jobs
CREATE TABLE IF NOT EXISTS ingestion_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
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

-- 14. External References
CREATE TABLE IF NOT EXISTS external_references (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    citation_key TEXT NOT NULL,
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
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, citation_key)
);

-- 15. PDF Page Notes
CREATE TABLE IF NOT EXISTS paper_notes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    quote_text TEXT,
    note_text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'amber'
        CHECK (color IN ('amber', 'sage', 'sky', 'rose')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 16. Vector Chunks (pgvector)
CREATE TABLE IF NOT EXISTS paper_chunks (
    chunk_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    section_name TEXT NOT NULL DEFAULT '',
    chunk_index INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL,
    embedding vector(384) NOT NULL
);

CREATE TABLE IF NOT EXISTS style_chunks (
    chunk_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    style_profile_id TEXT NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
    source_file TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    embedding vector(384) NOT NULL
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_user_citation_key ON papers(user_id, citation_key) WHERE citation_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_papers_user_status ON papers(user_id, ingestion_status);
CREATE INDEX IF NOT EXISTS idx_papers_user_year ON papers(user_id, year);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
CREATE INDEX IF NOT EXISTS idx_project_papers_user_project ON project_papers(user_id, project_id, screening_status);
CREATE INDEX IF NOT EXISTS idx_project_papers_paper ON project_papers(paper_id);
CREATE INDEX IF NOT EXISTS idx_variables_user ON variables(user_id);
CREATE INDEX IF NOT EXISTS idx_claims_user_paper ON claims(user_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_variables_user_paper ON paper_variables(user_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_variables_var ON paper_variables(variable_id);
CREATE INDEX IF NOT EXISTS idx_relationships_user_pair ON relationships(user_id, source_variable_id, target_variable_id);
CREATE INDEX IF NOT EXISTS idx_relationships_paper ON relationships(paper_id);
CREATE INDEX IF NOT EXISTS idx_scales_user_paper ON scales(user_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_scales_variable ON scales(variable_id);
CREATE INDEX IF NOT EXISTS idx_scales_alpha ON scales(cronbach_alpha);
CREATE INDEX IF NOT EXISTS idx_style_profiles_user ON style_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_drafts_user_project ON drafts(user_id, project_id);
CREATE INDEX IF NOT EXISTS idx_audit_results_user_draft_hash ON audit_results(user_id, draft_id, paragraph_hash);
CREATE INDEX IF NOT EXISTS idx_audit_findings_result ON audit_findings(audit_result_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_user_status ON ingestion_jobs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_external_references_user_doi ON external_references(user_id, doi);
CREATE INDEX IF NOT EXISTS idx_external_references_matched ON external_references(matched_paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_notes_user_paper_page ON paper_notes(user_id, paper_id, page_number);
CREATE INDEX IF NOT EXISTS idx_paper_chunks_user_paper ON paper_chunks(user_id, paper_id);
CREATE INDEX IF NOT EXISTS idx_style_chunks_user_profile ON style_chunks(user_id, style_profile_id);

-- Row Level Security enabled so direct anon/client Supabase access is denied by default
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE variables ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_variables ENABLE ROW LEVEL SECURITY;
ALTER TABLE relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE scales ENABLE ROW LEVEL SECURITY;
ALTER TABLE style_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingestion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE style_chunks ENABLE ROW LEVEL SECURITY;

-- Publishing Hub: Academic identity tracking & open-archive deposit records
CREATE TABLE IF NOT EXISTS academic_profiles (
    user_id TEXT PRIMARY KEY,
    orcid_id TEXT,
    openalex_author_id TEXT,
    semantic_scholar_id TEXT,
    display_name TEXT,
    affiliation TEXT,
    works_count INTEGER NOT NULL DEFAULT 0,
    cited_by_count INTEGER NOT NULL DEFAULT 0,
    h_index INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracked_publications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    paper_id TEXT,
    doi TEXT,
    title TEXT NOT NULL,
    year INTEGER,
    venue TEXT,
    work_type TEXT,
    citation_count INTEGER NOT NULL DEFAULT 0,
    is_open_access INTEGER NOT NULL DEFAULT 0,
    oa_url TEXT,
    publication_status TEXT NOT NULL DEFAULT 'unknown',
    platforms_json TEXT NOT NULL DEFAULT '{}',
    external_links_json TEXT NOT NULL DEFAULT '{}',
    last_checked_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deposit_records (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    paper_id TEXT,
    draft_id TEXT,
    platform TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    remote_id TEXT,
    remote_url TEXT,
    doi TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracked_publications_user_updated ON tracked_publications(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracked_publications_user_doi ON tracked_publications(user_id, doi);
CREATE INDEX IF NOT EXISTS idx_deposit_records_user_created ON deposit_records(user_id, created_at DESC);

ALTER TABLE academic_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracked_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposit_records ENABLE ROW LEVEL SECURITY;
