from __future__ import annotations

import pymupdf

from app.core.errors import AppError
from app.core.i18n import Locale, t
from app.db.repository import WebResearchRepository as ResearchRepository
from app.db.storage import PdfStorage
from app.db.vector_store import EmbeddingProvider, LocalHashEmbedder, WebVectorStore as VectorStore
from app.models.schemas import (
    ClaimType,
    DemoSeedResponse,
    ExtractedClaim,
    ExtractedMetadata,
    ExtractedRelationship,
    ExtractedSampleProfile,
    ExtractedScale,
    ExtractedVariable,
    PaperExtractionPayload,
    RelationshipDirection,
    ScreeningStatus,
    VariableRole,
)
from app.pipeline.grounding import ground_extraction_payload
from app.pipeline.pdf_extractor import chunk_document, extract_pdf_bytes


def _build_pdf_bytes(pages: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        page.insert_textbox(pymupdf.Rect(56, 56, 540, 740), text, fontsize=11)
    data = doc.tobytes()
    doc.close()
    return data


class DemoService:
    """Seeds an isolated, fully grounded 3-paper interactive demo workspace for the current user."""

    def __init__(
        self,
        repo: ResearchRepository,
        vector_store: VectorStore,
        embedder: EmbeddingProvider,
        storage: PdfStorage,
    ) -> None:
        self.repo = repo
        self.vector_store = vector_store
        self.embedder = embedder
        self.storage = storage

    def seed_demo_workspace(self, *, locale: Locale = "en") -> DemoSeedResponse:
        project_name = t(locale, "demo.project_name")
        known_names = {t("en", "demo.project_name"), t("tr", "demo.project_name")}
        for proj in self.repo.list_projects():
            if proj.name in known_names:
                existing_drafts = self.repo.list_drafts(project_id=proj.id)
                return DemoSeedResponse(
                    project_id=proj.id,
                    project_name=proj.name,
                    papers_created=0,
                    draft_id=existing_drafts[0].id if existing_drafts else None,
                    already_existed=True,
                )

        desc = (
            "Ready-to-explore literature pool with grounded quotes, contradiction cluster, and gap."
            if locale == "en"
            else "Doğrulanmış alıntılar, çelişki kümesi ve araştırma boşluğu içeren hazır keşif alanı."
        )
        project = self.repo.create_project(name=project_name, description=desc, color="#935711")

        specs: list[tuple[str, list[str], PaperExtractionPayload]] = [
            (
                "demo_hybrid_autonomy_2024.pdf",
                [
                    (
                        "Hybrid Autonomy and Work Engagement in Software Engineering Teams\n\n"
                        "Ada Lovelace, Alan Turing (2024)\nJournal of Organizational Behavior\n"
                        "Abstract: Survey of N = 380 software engineers across hybrid technology firms "
                        "examining how flexible remote work schedules and psychological safety foster work engagement."
                    ),
                    (
                        "Results & Measurement\n\n"
                        "Structural equation modeling (SEM) revealed that Remote Work positively predicted "
                        "Work Engagement (beta = 0.46, p < 0.001) when autonomy remained high. "
                        "Psychological Safety also positively increased Work Engagement (beta = 0.39, p < 0.001). "
                        "Work Engagement was measured with the 9-item Utrecht Work Engagement Scale (UWES-9), "
                        "showing strong internal consistency (Cronbach alpha = 0.91)."
                    ),
                ],
                PaperExtractionPayload(
                    metadata=ExtractedMetadata(
                        title="Hybrid Autonomy and Work Engagement in Software Engineering Teams",
                        authors=["Lovelace, Ada", "Turing, Alan"],
                        year=2024,
                        journal="Journal of Organizational Behavior",
                        doi="10.1000/demo.2024.001",
                        abstract="Examines hybrid remote work and psychological safety in tech teams.",
                        language="en",
                    ),
                    sample_profile=ExtractedSampleProfile(
                        sample_size=380,
                        sample_population="Software Engineers",
                        sampling_method="Purposive",
                        study_context="Hybrid Technology Firms",
                        statistical_methods=["SEM", "CFA"],
                        research_design="Cross-sectional",
                    ),
                    variables=[
                        ExtractedVariable(name="Remote Work", role=VariableRole.INDEPENDENT, page_number=1),
                        ExtractedVariable(name="Psychological Safety", role=VariableRole.INDEPENDENT, page_number=1),
                        ExtractedVariable(name="Work Engagement", role=VariableRole.DEPENDENT, page_number=2),
                    ],
                    relationships=[
                        ExtractedRelationship(
                            source_variable="Remote Work",
                            target_variable="Work Engagement",
                            source_role=VariableRole.INDEPENDENT,
                            target_role=VariableRole.DEPENDENT,
                            direction=RelationshipDirection.POSITIVE,
                            effect_size=0.46,
                            effect_metric="beta",
                            p_value="< 0.001",
                            statistical_method="SEM",
                            page_number=2,
                            quote_snippet="Remote Work positively predicted Work Engagement (beta = 0.46, p < 0.001)",
                            confidence_score=0.95,
                        ),
                        ExtractedRelationship(
                            source_variable="Psychological Safety",
                            target_variable="Work Engagement",
                            source_role=VariableRole.INDEPENDENT,
                            target_role=VariableRole.DEPENDENT,
                            direction=RelationshipDirection.POSITIVE,
                            effect_size=0.39,
                            effect_metric="beta",
                            p_value="< 0.001",
                            statistical_method="SEM",
                            page_number=2,
                            quote_snippet="Psychological Safety also positively increased Work Engagement (beta = 0.39, p < 0.001)",
                            confidence_score=0.93,
                        ),
                    ],
                    scales=[
                        ExtractedScale(
                            variable_name="Work Engagement",
                            name="Utrecht Work Engagement Scale (UWES-9)",
                            original_authors="Schaufeli et al.",
                            original_year=2006,
                            item_count=9,
                            cronbach_alpha=0.91,
                            composite_reliability=0.93,
                            ave=0.64,
                            response_format="7-point Likert",
                            language="en",
                            page_number=2,
                            quote_snippet="Work Engagement was measured with the 9-item Utrecht Work Engagement Scale (UWES-9)",
                        )
                    ],
                    claims=[
                        ExtractedClaim(
                            claim_text="Hybrid autonomy enables remote work to strengthen software engineer work engagement.",
                            claim_type=ClaimType.MAIN_FINDING,
                            page_number=2,
                            section_name="Results",
                            quote_snippet="Remote Work positively predicted Work Engagement (beta = 0.46, p < 0.001)",
                            confidence_score=0.94,
                        )
                    ],
                ),
            ),
            (
                "demo_shift_isolation_2023.pdf",
                [
                    (
                        "Remote Isolation and Work Engagement Decline in Operational Centers\n\n"
                        "Grace Hopper (2023)\nApplied Ergonomics & Work Quarterly\n"
                        "Abstract: Examines N = 215 full-time remote service operators experiencing high isolation."
                    ),
                    (
                        "Empirical Findings\n\n"
                        "Ordinary least squares regression demonstrated that Remote Work negatively affected "
                        "Work Engagement (beta = -0.27, p = 0.008) when supervisor feedback was scarce. "
                        "Short Work Engagement Inventory demonstrated Cronbach alpha = 0.84."
                    ),
                ],
                PaperExtractionPayload(
                    metadata=ExtractedMetadata(
                        title="Remote Isolation and Work Engagement Decline in Operational Centers",
                        authors=["Hopper, Grace"],
                        year=2023,
                        journal="Applied Ergonomics & Work Quarterly",
                        doi="10.1000/demo.2023.002",
                        abstract="Shows negative engagement impact of mandatory full-remote isolation.",
                        language="en",
                    ),
                    sample_profile=ExtractedSampleProfile(
                        sample_size=215,
                        sample_population="Operational Center Staff",
                        sampling_method="Stratified",
                        study_context="Remote Service Centers",
                        statistical_methods=["OLS Regression"],
                        research_design="Cross-sectional",
                    ),
                    variables=[
                        ExtractedVariable(name="Remote Work", role=VariableRole.INDEPENDENT, page_number=1),
                        ExtractedVariable(name="Work Engagement", role=VariableRole.DEPENDENT, page_number=2),
                    ],
                    relationships=[
                        ExtractedRelationship(
                            source_variable="Remote Work",
                            target_variable="Work Engagement",
                            source_role=VariableRole.INDEPENDENT,
                            target_role=VariableRole.DEPENDENT,
                            direction=RelationshipDirection.NEGATIVE,
                            effect_size=-0.27,
                            effect_metric="beta",
                            p_value="0.008",
                            statistical_method="OLS Regression",
                            page_number=2,
                            quote_snippet="Remote Work negatively affected Work Engagement (beta = -0.27, p = 0.008)",
                            confidence_score=0.92,
                        ),
                    ],
                    scales=[
                        ExtractedScale(
                            variable_name="Work Engagement",
                            name="Short Work Engagement Inventory",
                            item_count=6,
                            cronbach_alpha=0.84,
                            response_format="5-point Likert",
                            language="en",
                            page_number=2,
                            quote_snippet="Short Work Engagement Inventory demonstrated Cronbach alpha = 0.84",
                        )
                    ],
                    claims=[
                        ExtractedClaim(
                            claim_text="Mandatory remote isolation reduces employee engagement without supervisor support.",
                            claim_type=ClaimType.MAIN_FINDING,
                            page_number=2,
                            section_name="Results",
                            quote_snippet="Remote Work negatively affected Work Engagement (beta = -0.27, p = 0.008)",
                            confidence_score=0.91,
                        )
                    ],
                ),
            ),
            (
                "demo_safety_creativity_2025.pdf",
                [
                    (
                        "Psychological Safety and Team Creativity Across Knowledge Firms\n\n"
                        "Katherine Johnson (2025)\nAcademy of Innovation Research\n"
                        "Abstract: Multi-level HLM analysis of N = 290 R&D specialists testing psychological safety "
                        "and shared work engagement as drivers of team creativity."
                    ),
                    (
                        "Results\n\n"
                        "Hierarchical linear modeling (HLM) indicated that Psychological Safety positively predicted "
                        "Team Creativity (beta = 0.41, p < 0.001). Additionally, Work Engagement positively "
                        "predicted Team Creativity (beta = 0.34, p = 0.002). The 7-item Edmondson Psychological Safety Scale "
                        "achieved Cronbach alpha = 0.87."
                    ),
                ],
                PaperExtractionPayload(
                    metadata=ExtractedMetadata(
                        title="Psychological Safety and Team Creativity Across Knowledge Firms",
                        authors=["Johnson, Katherine"],
                        year=2025,
                        journal="Academy of Innovation Research",
                        doi="10.1000/demo.2025.003",
                        abstract="Links psychological safety and engagement to team creativity.",
                        language="en",
                    ),
                    sample_profile=ExtractedSampleProfile(
                        sample_size=290,
                        sample_population="R&D Specialists",
                        sampling_method="Cluster",
                        study_context="Knowledge-Intensive Firms",
                        statistical_methods=["HLM", "SEM"],
                        research_design="Multi-level",
                    ),
                    variables=[
                        ExtractedVariable(name="Psychological Safety", role=VariableRole.INDEPENDENT, page_number=1),
                        ExtractedVariable(name="Work Engagement", role=VariableRole.MEDIATOR, page_number=2),
                        ExtractedVariable(name="Team Creativity", role=VariableRole.DEPENDENT, page_number=2),
                    ],
                    relationships=[
                        ExtractedRelationship(
                            source_variable="Psychological Safety",
                            target_variable="Team Creativity",
                            source_role=VariableRole.INDEPENDENT,
                            target_role=VariableRole.DEPENDENT,
                            direction=RelationshipDirection.POSITIVE,
                            effect_size=0.41,
                            effect_metric="beta",
                            p_value="< 0.001",
                            statistical_method="HLM",
                            page_number=2,
                            quote_snippet="Psychological Safety positively predicted Team Creativity (beta = 0.41, p < 0.001)",
                            confidence_score=0.94,
                        ),
                        ExtractedRelationship(
                            source_variable="Work Engagement",
                            target_variable="Team Creativity",
                            source_role=VariableRole.MEDIATOR,
                            target_role=VariableRole.DEPENDENT,
                            direction=RelationshipDirection.POSITIVE,
                            effect_size=0.34,
                            effect_metric="beta",
                            p_value="0.002",
                            statistical_method="HLM",
                            page_number=2,
                            quote_snippet="Work Engagement positively predicted Team Creativity (beta = 0.34, p = 0.002)",
                            confidence_score=0.91,
                        ),
                    ],
                    scales=[
                        ExtractedScale(
                            variable_name="Psychological Safety",
                            name="Edmondson Psychological Safety Scale",
                            original_authors="Edmondson",
                            original_year=1999,
                            item_count=7,
                            cronbach_alpha=0.87,
                            composite_reliability=0.89,
                            ave=0.58,
                            response_format="7-point Likert",
                            language="en",
                            page_number=2,
                            quote_snippet="7-item Edmondson Psychological Safety Scale achieved Cronbach alpha = 0.87",
                        )
                    ],
                    claims=[
                        ExtractedClaim(
                            claim_text="Psychological safety fosters team creativity via engaged experimentation.",
                            claim_type=ClaimType.MAIN_FINDING,
                            page_number=2,
                            section_name="Results",
                            quote_snippet="Psychological Safety positively predicted Team Creativity (beta = 0.41, p < 0.001)",
                            confidence_score=0.92,
                        )
                    ],
                ),
            ),
        ]

        created_keys: list[str] = []
        papers_created = 0

        for filename, pages, payload in specs:
            pdf_bytes = _build_pdf_bytes(pages)
            doc = extract_pdf_bytes(pdf_bytes, filename)
            existing = self.repo.get_paper_by_hash(doc.file_hash_sha256)
            if existing is not None:
                paper_id = existing.id
                if existing.citation_key:
                    created_keys.append(existing.citation_key)
                self.repo.add_paper_to_project(project.id, paper_id)
                self.repo.update_paper_screening(
                    project.id, paper_id, screening_status=ScreeningStatus.INCLUDED
                )
                continue

            paper = self.repo.create_or_reset_paper_stub(
                file_path=filename,
                file_hash_sha256=doc.file_hash_sha256,
                page_count=doc.page_count,
                title_hint=payload.metadata.title,
                file_size_bytes=len(pdf_bytes),
            )
            storage_key = self.storage.save_pdf(self.repo.user_id, paper.id, pdf_bytes)
            self.repo.update_paper_file_location(paper.id, storage_key, len(pdf_bytes))

            grounding = ground_extraction_payload(payload, doc)
            self.repo.persist_validated_extraction(
                paper_id=paper.id,
                payload=payload,
                grounding=grounding,
            )
            completed = self.repo.mark_paper_completed(paper.id)
            if completed.citation_key:
                created_keys.append(completed.citation_key)

            self.repo.add_paper_to_project(project.id, paper.id)
            self.repo.update_paper_screening(
                project.id, paper.id, screening_status=ScreeningStatus.INCLUDED
            )

            chunks = chunk_document(paper.id, doc)
            if chunks:
                try:
                    vectors = self.embedder.embed_texts([c.text for c in chunks])
                except AppError:
                    fallback = LocalHashEmbedder(dim=self.vector_store.embedding_dim)
                    vectors = fallback.embed_texts([c.text for c in chunks])
                self.vector_store.upsert_paper_chunks(paper.id, chunks, vectors)

            papers_created += 1

        draft_id: str | None = None
        if len(created_keys) >= 3:
            k_love, k_hop, k_john = created_keys[0], created_keys[1], created_keys[2]
            draft_title = (
                "Demo: Remote Work Synthesis"
                if locale == "en"
                else "Demo: Uzaktan Çalışma Sentezi"
            )
            draft_md = (
                f"## Hybrid Autonomy vs. Isolation\n\n"
                f"Empirical evidence reveals contrasting pathways: autonomous hybrid teams report higher work engagement [@{k_love}], "
                f"whereas isolated remote operational staff report lower engagement [@{k_hop}].\n\n"
                f"Psychological safety positively increases team creativity and work engagement across R&D firms [@{k_john}]. "
                f"Click Audit Paragraph on this sentence to test citation suggestions."
            )
            created_draft = self.repo.create_draft(
                title=draft_title,
                content_markdown=draft_md,
                project_id=project.id,
            )
            draft_id = created_draft.id

        return DemoSeedResponse(
            project_id=project.id,
            project_name=project.name,
            papers_created=papers_created,
            draft_id=draft_id,
            already_existed=False,
        )
