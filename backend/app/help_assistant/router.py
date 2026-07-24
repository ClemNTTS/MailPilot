from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from typing import Literal

from .. import models
from ..api.dependencies import current_user
from ..database import get_db
from .service import answer, suggestions

router = APIRouter(prefix="/api/v1/help", tags=["help"])


class HelpTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=900)
    topic: str | None = Field(default=None, max_length=50, pattern=r"^[a-z-]+$")


class HelpScreenContext(BaseModel):
    page_title: str | None = Field(default=None, max_length=100)
    active_section: str | None = Field(default=None, max_length=80)
    status: str | None = Field(default=None, max_length=80)
    error_code: str | None = Field(default=None, max_length=80)
    has_error: bool | None = None
    selected_count: int | None = Field(default=None, ge=0, le=1000)


class HelpQuestion(BaseModel):
    message: str = Field(min_length=2, max_length=1200)
    page_context: str = Field(default="/", max_length=300, pattern=r"^/")
    history: list[HelpTurn] = Field(default_factory=list, max_length=6)
    screen_context: HelpScreenContext | None = None


@router.get("/suggestions")
def help_suggestions(page_context: str = "/", user: models.User = Depends(current_user)):
    return {"items": suggestions(page_context, user.role)}


@router.post("/chat")
def help_chat(
    body: HelpQuestion, user: models.User = Depends(current_user), db: Session = Depends(get_db)
):
    return answer(
        db,
        user,
        body.message,
        body.page_context,
        [turn.model_dump(exclude_none=True) for turn in body.history],
        body.screen_context.model_dump(exclude_none=True) if body.screen_context else None,
    )
