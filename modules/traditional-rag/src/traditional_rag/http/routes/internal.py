from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from traditional_rag.core.errors import TraditionalRagPermissionError
from traditional_rag.core.sources import create_team_source, ensure_default_private_source
from traditional_rag.core.types import UserContext
from traditional_rag.http.auth import require_internal_user
from traditional_rag.http.errors import raise_http_error
from traditional_rag.http.serializers import to_public_source

router = APIRouter(prefix="/internal")


class CreateTeamSourceRequest(BaseModel):
    team_name: str | None = Field(default=None, max_length=96)


@router.post("/users/default-source")
async def initialize_user(user: UserContext = Depends(require_internal_user)) -> dict:
    try:
        source = await ensure_default_private_source(user.user_id, user.username)
        return {"status": "ok", "service": "traditional-rag", "user_id": user.user_id, "source": to_public_source(source)}
    except Exception as error:
        raise_http_error(error)


@router.post("/team-sources/{team_id}")
def create_team_source_route(
    team_id: str,
    body: CreateTeamSourceRequest | None = None,
    user: UserContext = Depends(require_internal_user),
) -> dict:
    """创建团队 source（幂等，id 固定为 team-<team_id>）。仅管理员（平台层调用）。"""
    try:
        if not user.is_admin:
            raise TraditionalRagPermissionError("只有管理员可以创建团队 source")
        team_name = (body.team_name if body and body.team_name else team_id).strip()
        source = create_team_source(team_id, team_name)
        return {"source": to_public_source(source)}
    except Exception as error:
        raise_http_error(error)
