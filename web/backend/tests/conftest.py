from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.models.schemas import (
    ClaimType,
    ExtractedClaim,
    ExtractedMetadata,
    ExtractedRelationship,
    ExtractedSampleProfile,
    ExtractedScale,
    ExtractedVariable,
    PaperExtractionPayload,
    RelationshipDirection,
    VariableRole,
)
from app.pipeline.pdf_extractor import ExtractedDocument


def make_text_pdf_bytes(pages_text: list[str]) -> bytes:
    doc = pymupdf.open()
    for page_text in pages_text:
        page = doc.new_page()
        page.insert_text((72, 72), page_text)
    data = doc.tobytes()
    doc.close()
    return data


def make_blank_pdf_bytes(num_pages: int = 2) -> bytes:
    doc = pymupdf.open()
    for _ in range(num_pages):
        doc.new_page()
    data = doc.tobytes()
    doc.close()
    return data


class StubLLMExtractor:
    def __init__(self, payload: PaperExtractionPayload | None = None) -> None:
        self._payload = payload
        self._by_filename: dict[str, PaperExtractionPayload] = {}

    def register(self, filename: str, payload: PaperExtractionPayload) -> None:
        self._by_filename[filename] = payload

    async def extract(self, doc: ExtractedDocument) -> PaperExtractionPayload:
        if doc.file_path.name in self._by_filename:
            return self._by_filename[doc.file_path.name]
        if self._payload is not None:
            return self._payload
        return build_sample_payload(title=f"Sample Paper ({doc.file_path.name})")


def build_sample_payload(
    *,
    title: str = "Transformational Leadership and Employee Engagement",
    direction: RelationshipDirection = RelationshipDirection.POSITIVE,
    alpha: float | None = 0.89,
    sample_size: int | None = 312,
    year: int | None = 2024,
    page_number: int = 2,
    extra_vars: tuple[str, str] = ("Transformational Leadership", "Employee Engagement"),
) -> PaperExtractionPayload:
    return PaperExtractionPayload(
        metadata=ExtractedMetadata(
            title=title,
            authors=["Ada Lovelace", "Alan Turing"],
            year=year,
            journal="Journal of Applied Research",
            doi="10.1000/test.2024.001",
            abstract="Examines leadership effects on engagement.",
            language="en",
        ),
        sample_profile=ExtractedSampleProfile(
            sample_size=sample_size,
            sample_population="Software Engineers",
            sampling_method="Purposive",
            study_context="Tech industry",
            statistical_methods=["SEM", "CFA"],
            research_design="Cross-sectional",
        ),
        variables=[
            ExtractedVariable(name=extra_vars[0], role=VariableRole.INDEPENDENT, page_number=1),
            ExtractedVariable(name=extra_vars[1], role=VariableRole.DEPENDENT, page_number=1),
        ],
        relationships=[
            ExtractedRelationship(
                source_variable=extra_vars[0],
                target_variable=extra_vars[1],
                source_role=VariableRole.INDEPENDENT,
                target_role=VariableRole.DEPENDENT,
                direction=direction,
                effect_size=0.45 if direction == RelationshipDirection.POSITIVE else -0.32,
                effect_metric="beta",
                p_value="< 0.001",
                statistical_method="SEM",
                page_number=page_number,
                quote_snippet=f"{extra_vars[0]} significantly predicted {extra_vars[1]}.",
                confidence_score=0.92,
            )
        ],
        scales=[
            ExtractedScale(
                variable_name=extra_vars[1],
                name="Utrecht Work Engagement Scale",
                original_authors="Schaufeli et al.",
                original_year=2006,
                item_count=9,
                cronbach_alpha=alpha,
                composite_reliability=0.91,
                ave=0.62,
                response_format="7-point Likert",
                language="en",
                page_number=page_number,
            )
        ],
        claims=[
            ExtractedClaim(
                claim_text=f"{extra_vars[0]} shows a {direction.value} association with {extra_vars[1]}.",
                claim_type=ClaimType.MAIN_FINDING,
                page_number=page_number,
                section_name="Results",
                quote_snippet="Path coefficient was significant.",
                confidence_score=0.9,
            )
        ],
    )


@pytest.fixture()
def web_settings(tmp_path: Path) -> WebSettings:
    return WebSettings(
        app_env="development",
        auth_mode="dev",
        database_url="",
        sqlite_path=tmp_path / "web_test.db",
        local_storage_dir=tmp_path / "pdfs",
        max_pdf_upload_mb=2,
        max_papers_per_user=10,
        max_user_storage_mb=10,
    )


@pytest.fixture()
def stub_extractor() -> StubLLMExtractor:
    return StubLLMExtractor()


@pytest.fixture()
def web_client(web_settings: WebSettings, stub_extractor: StubLLMExtractor) -> TestClient:
    app = create_app(
        settings=web_settings,
        llm_extractor=stub_extractor,
        embedder=LocalHashEmbedder(dim=384),
    )
    with TestClient(app) as client:
        yield client


def wait_for_job_sync(
    client: TestClient,
    job_id: str,
    *,
    headers: dict[str, str] | None = None,
    timeout_iters: int = 60,
) -> dict[str, Any]:
    for _ in range(timeout_iters):
        res = client.get(f"/api/v1/jobs/{job_id}", headers=headers or {})
        assert res.status_code == 200
        data = res.json()
        if data["status"] in ("completed", "failed"):
            return data
        time.sleep(0.05)
    raise TimeoutError(f"Job {job_id} did not finish in time")
