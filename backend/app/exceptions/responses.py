from pydantic import BaseModel


class ExceptionsRefreshedOut(BaseModel):
    created: int


class ExceptionsUpdatedOut(BaseModel):
    updated: int
