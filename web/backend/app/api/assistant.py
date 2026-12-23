from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_qa_service, get_request_locale
from app.core.i18n import Locale
from app.models.schemas import QAAnswerResponse, QAAskRequest
from app.services.qa_service import QAService

router = APIRouter(tags=["assistant"])


@router.post("/qa/ask", response_model=QAAnswerResponse)
def ask_literature_pool(
    body: QAAskRequest,
    locale: Locale = Depends(get_request_locale),
    qa_service: QAService = Depends(get_qa_service),
) -> QAAnswerResponse:
    return qa_service.answer_question(body, locale=locale)
