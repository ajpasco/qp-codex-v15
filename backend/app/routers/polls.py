import re
from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.db import request_session
from app.schemas import PollSnapshot, PublishResponse
from app.services import polls

router = APIRouter(prefix="/api/polls")
PollSession = Annotated[Session, Depends(request_session)]
PRIVATE_KEY = re.compile(r"[0-9a-f]{64}")
LOOPBACK_ORIGIN = re.compile(r"http://(?:127\.0\.0\.1|localhost):[0-9]+")


def same_origin(request: Request) -> bool:
    origin = request.headers.get("origin")
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site is not None and fetch_site != "same-origin":
        return False
    if origin is None or origin == request.app.state.public_origin:
        return True
    # The packaged local smoke test uses Next's loopback rewrite and an ephemeral port.
    return (
        LOOPBACK_ORIGIN.fullmatch(origin) is not None
        and origin == f"http://{request.headers.get('x-forwarded-host')}"
    )


async def publication_json(request: Request) -> object:
    if not same_origin(request):
        raise HTTPException(403, "cross_origin")
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "json_required")
    try:
        return cast(object, await request.json())
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "invalid_submission") from exc


@router.post("", status_code=201, response_model=PublishResponse)
def publish_poll(
    request: Request, response: Response, session: PollSession,
    payload: Annotated[object, Depends(publication_json)],
) -> PublishResponse | JSONResponse:
    key = request.headers.get("x-publish-key", "")
    proof = request.headers.get("x-creator-proof")
    if PRIVATE_KEY.fullmatch(key) is None or (proof is not None and PRIVATE_KEY.fullmatch(proof) is None):
        raise HTTPException(422, "invalid_submission")
    try:
        share_id, created = polls.publish(session, payload, key, proof)
    except ValidationError as exc:
        errors = {}
        for issue in exc.errors(include_input=False, include_context=False, include_url=False):
            path = issue["loc"]
            field = "ballot"
            if path and path[0] in {"question", "options", "share_id"}:
                field = ".".join(map(str, path))
            code = issue["type"]
            if field == "options" and code in {"too_short", "too_long"}:
                code = "option_count"
            errors[field] = code
        return JSONResponse({"errors": errors}, status_code=422)
    except polls.PublishConflict as exc:
        raise HTTPException(409, "publish_conflict") from exc
    except polls.PublishGone as exc:
        raise HTTPException(410, "poll_unavailable") from exc
    response.status_code = 201 if created else 200
    return PublishResponse(share_url=f"/p/{share_id}")


@router.get("/{poll_id}")
def open_poll(poll_id: str, session: PollSession) -> PollSnapshot:
    try:
        share_id = UUID(poll_id)
    except ValueError as exc:
        raise HTTPException(404, "poll_unavailable") from exc
    result = polls.snapshot(session, share_id)
    if result is None:
        raise HTTPException(404, "poll_unavailable")
    return result
