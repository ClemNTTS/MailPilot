from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import current_user
from ..database import get_db
from .service import answer, suggestions

router = APIRouter(prefix="/api/v1/help", tags=["help"])

class HelpQuestion(BaseModel):
    message: str = Field(min_length=2, max_length=1200)
    page_context: str = Field(default="/", max_length=300, pattern=r"^/")

@router.get("/suggestions")
def help_suggestions(page_context: str = "/", user: models.User = Depends(current_user)):
    return {"items": suggestions(page_context, user.role)}

@router.post("/chat")
def help_chat(body: HelpQuestion, user: models.User = Depends(current_user), db: Session = Depends(get_db)):
    return answer(db, user, body.message, body.page_context)
