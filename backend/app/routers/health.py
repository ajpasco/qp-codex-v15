from threading import BoundedSemaphore

from anyio import move_on_after, to_thread
from fastapi import APIRouter, Request, Response
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.db import open_session
from app.schemas import HealthResponse, VersionResponse

router = APIRouter(prefix="/api")
probe_slots = BoundedSemaphore(5)


def database_is_ready(request: Request) -> bool:
    # Timed-out workers still own their sessions until the database call exits.
    if not probe_slots.acquire(blocking=False):
        return False
    try:
        with open_session(request) as session, session.begin():
            session.execute(text("SET LOCAL statement_timeout = '1000ms'"))
            revisions = session.scalars(text("SELECT version_num FROM public.alembic_version"))
            return set(revisions) == {request.app.state.migration_head}
    except SQLAlchemyError:
        return False
    finally:
        probe_slots.release()


@router.get("/health", responses={503: {"model": HealthResponse}})
async def health(request: Request, response: Response) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store"
    with move_on_after(2.5):
        if await to_thread.run_sync(database_is_ready, request, abandon_on_cancel=True):
            return HealthResponse(status="ok")
    response.status_code = 503
    return HealthResponse(status="unavailable")


@router.get("/version")
def version(request: Request, response: Response) -> VersionResponse:
    response.headers["Cache-Control"] = "no-store"
    return VersionResponse(sha=request.app.state.release_sha)
