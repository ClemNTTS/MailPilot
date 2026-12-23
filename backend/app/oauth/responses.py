"""What the sign-in applications card of the settings receives."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


class GuideStepOut(BaseModel):
    title: str
    text: str
    # Which value of the card the step offers to copy; absent when there is none.
    # (``copy`` itself is a method of BaseModel.)
    copy_: Literal["redirect_uri", "permissions"] | None = Field(default=None, alias="copy")


class OAuthAppOut(BaseModel):
    secret_expires_on: date | None
    secret_days_left: int | None
    provider: Literal["gmail", "microsoft"]
    label: str
    configured: bool
    source: str  # organization, environment or none
    client_id: str
    has_secret: bool
    tenant: str | None
    redirect_uri: str
    scopes: list[str]
    console_label: str
    console_url: str
    who: str
    permissions: list[str]
    steps: list[GuideStepOut]
    notice: str | None


class OAuthAppTestOut(BaseModel):
    ok: bool
    message: str
