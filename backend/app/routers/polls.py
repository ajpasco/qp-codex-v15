import re
from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.db import request_session
from app.schemas import (
    PersonalPoll,
    PollSnapshot,
    PublishResponse,
    VoteRequest,
    VoteResponse,
)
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


async def poll_json(request: Request) -> object:
    if not same_origin(request):
        raise HTTPException(403, "cross_origin")
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "json_required")
    try:
        return cast(object, await request.json())
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "invalid_submission") from exc


def share_uuid(poll_id: str) -> UUID:
    try:
        return UUID(poll_id)
    except ValueError as exc:
        raise HTTPException(404, "poll_unavailable") from exc


ShareId = Annotated[UUID, Depends(share_uuid)]
PollJson = Annotated[object, Depends(poll_json)]


def ballot_errors(exc: ValidationError) -> JSONResponse:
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


@router.post("", status_code=201, response_model=PublishResponse)
def publish_poll(
    request: Request, response: Response, session: PollSession,
    payload: PollJson,
) -> PublishResponse | JSONResponse:
    key = request.headers.get("x-publish-key", "")
    proof = request.headers.get("x-creator-proof")
    if PRIVATE_KEY.fullmatch(key) is None or (proof is not None and PRIVATE_KEY.fullmatch(proof) is None):
        raise HTTPException(422, "invalid_submission")
    try:
        share_id, created = polls.publish(session, payload, key, proof)
    except ValidationError as exc:
        return ballot_errors(exc)
    except polls.PublishConflict as exc:
        raise HTTPException(409, "publish_conflict") from exc
    except polls.PublishGone as exc:
        raise HTTPException(410, "poll_unavailable") from exc
    response.status_code = 201 if created else 200
    return PublishResponse(share_url=f"/p/{share_id}")


@router.get("/{poll_id}")
def open_poll(poll_id: ShareId, session: PollSession, response: Response) -> PollSnapshot:
    result = polls.snapshot(session, poll_id)
    if result is None:
        raise HTTPException(404, "poll_unavailable")
    response.headers["Content-Location"] = f"/api/polls/{poll_id}"
    return result


@router.get("/{poll_id}/me")
def my_poll(poll_id: ShareId, request: Request, session: PollSession) -> PersonalPoll:
    if not same_origin(request):
        raise HTTPException(403, "cross_origin")
    marker = request.headers.get("x-vote-marker", "")
    proof = request.headers.get("x-creator-proof", "")
    try:
        return polls.personal_poll(
            session, poll_id,
            marker if PRIVATE_KEY.fullmatch(marker) else None,
            proof if PRIVATE_KEY.fullmatch(proof) else None,
        )
    except polls.PollUnavailable as exc:
        raise HTTPException(404, "poll_unavailable") from exc


@router.put("/{poll_id}", response_model=PollSnapshot)
def edit_poll(
    poll_id: ShareId, request: Request, session: PollSession, payload: PollJson,
) -> PollSnapshot | JSONResponse:
    proof = request.headers.get("x-creator-proof", "")
    if PRIVATE_KEY.fullmatch(proof) is None:
        raise HTTPException(403, "creator_proof_required")
    try:
        return polls.edit(session, poll_id, payload, proof)
    except ValidationError as exc:
        return ballot_errors(exc)
    except polls.PollUnavailable as exc:
        raise HTTPException(404, "poll_unavailable") from exc
    except polls.CreatorProofRequired as exc:
        raise HTTPException(403, "creator_proof_required") from exc
    except polls.EditingClosed as exc:
        raise HTTPException(409, "editing_closed") from exc
    except polls.EditRevisionRequired:
        return JSONResponse({"errors": {"ballot": "missing"}}, status_code=422)
    except polls.EditConflict as exc:
        raise HTTPException(409, "edit_conflict", headers={"ETag": f'"{exc.revision}"'}) from exc


@router.post("/{poll_id}/votes", response_model=VoteResponse)
def vote(
    poll_id: ShareId, request: Request, session: PollSession, payload: PollJson,
) -> VoteResponse | JSONResponse:
    marker = request.headers.get("x-vote-marker", "")
    if PRIVATE_KEY.fullmatch(marker) is None:
        raise HTTPException(422, "invalid_marker")
    try:
        vote_request = VoteRequest.model_validate(payload)
        return polls.vote(session, poll_id, vote_request.option_id, marker)
    except ValidationError as exc:
        raise HTTPException(422, "invalid_submission") from exc
    except polls.PollUnavailable as exc:
        raise HTTPException(404, "poll_unavailable") from exc
    except polls.InvalidOption as exc:
        return JSONResponse({"detail": "invalid_option", "snapshot": exc.ballot.model_dump(mode="json")}, status_code=409)


@router.delete("/{poll_id}", status_code=204, response_class=Response)
def delete_poll(poll_id: ShareId, request: Request, session: PollSession) -> Response:
    if not same_origin(request):
        raise HTTPException(403, "cross_origin")
    proof = request.headers.get("x-creator-proof", "")
    key = request.headers.get("x-delete-key", "")
    try:
        polls.delete(
            session, poll_id,
            proof if PRIVATE_KEY.fullmatch(proof) else None,
            key if PRIVATE_KEY.fullmatch(key) else None,
        )
    except polls.PollUnavailable as exc:
        raise HTTPException(404, "poll_unavailable") from exc
    except polls.CreatorProofRequired as exc:
        raise HTTPException(403, "creator_proof_required") from exc
    except polls.InvalidDeleteKey as exc:
        raise HTTPException(422, "invalid_delete_key") from exc
    return Response(status_code=204)
