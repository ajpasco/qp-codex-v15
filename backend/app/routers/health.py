from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db import request_session
from app.schemas import HealthResponse, VersionResponse

router = APIRouter(prefix="/api")


@router.get("/health", responses={503: {"model": HealthResponse}})
def health(
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(request_session)],
) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store"
    try:
        with session.begin():
            session.execute(text("SET LOCAL statement_timeout = '1000ms'"))
            revisions = session.scalars(text("SELECT version_num FROM public.alembic_version"))
            if set(revisions) == {request.app.state.migration_head}:
                return HealthResponse(status="ok")
    except SQLAlchemyError:
        pass

    response.status_code = 503
    return HealthResponse(status="unavailable")


@router.get("/version")
def version(request: Request, response: Response) -> VersionResponse:
    response.headers["Cache-Control"] = "no-store"
    return VersionResponse(sha=request.app.state.release_sha)
