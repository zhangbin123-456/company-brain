from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from traditional_rag.core.documents import review_document
from traditional_rag.core.types import UserContext
from traditional_rag.http.auth import require_internal_user
from traditional_rag.http.errors import raise_http_error

router = APIRouter(prefix="/traditional")


class ReviewDocumentRequest(BaseModel):
    action: str = Field(pattern="^(approve|reject)$")
    note: str | None = Field(default=None, max_length=2000)
    target_source_id: str | None = None


@router.post("/review/documents/{document_id}")
def review_document_route(
    document_id: str,
    body: ReviewDocumentRequest,
    user: UserContext = Depends(require_internal_user),
) -> dict:
    try:
        return review_document(
            user,
            document_id,
            body.action,
            note=body.note,
            target_source_id=body.target_source_id,
        )
    except Exception as error:
        raise_http_error(error)
