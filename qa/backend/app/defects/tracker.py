"""Deliver QA's durable outbox and refresh the linked bugs' development status."""

import json
import logging
import os
import time
from datetime import UTC, datetime
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_engine
from app import events
from app.models import Defect, DefectHistory, OutboxMessage, TrackerStatusMapping
from app.models.enums import ChangeSource, DefectStatus, OutboxKind, TrackerSyncState

log = logging.getLogger(__name__)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def endpoint(name: str, local_hosts: set[str]) -> str:
    value = os.environ[name].rstrip("/")
    parsed = urlsplit(value)
    local = get_settings().app_env == "development" and parsed.hostname in local_hosts
    if (
        not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or not (parsed.scheme == "https" or (parsed.scheme == "http" and local))
    ):
        raise ValueError(f"Invalid {name}")
    return value


def read(request: Request) -> dict:
    with build_opener(NoRedirect).open(request, timeout=5) as response:
        return json.load(response)


def token(url: str, id_env: str, secret_env: str) -> str:
    return read(
        Request(
            url,
            data=urlencode(
                {
                    "grant_type": "client_credentials",
                    "client_id": os.environ[id_env],
                    "client_secret": os.environ[secret_env],
                }
            ).encode(),
        )
    )["access_token"]


def tracker_request(base: str, path: str, access_token: str, method="GET", body=None) -> dict:
    return read(
        Request(
            base + path,
            method=method,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            data=json.dumps(body).encode() if body is not None else None,
        )
    )


def deliver(base: str, ui_base: str, access_token: str) -> None:
    with Session(get_engine()) as session, session.begin():
        messages = session.scalars(
            select(OutboxMessage)
            .where(
                OutboxMessage.kind == OutboxKind.TRACKER_BUG,
                OutboxMessage.destination == "task-tracker",
                OutboxMessage.sent_at.is_(None),
                OutboxMessage.attempts < 5,
            )
            .order_by(OutboxMessage.created_at, OutboxMessage.id)
            .limit(10)
            .with_for_update(skip_locked=True)
        )
        for message in messages:
            defect = session.scalar(select(Defect).where(Defect.key == message.partition_key))
            if defect is None:
                message.attempts = 5
                message.last_error = "Missing defect"
                continue
            try:
                if "path" in message.payload:
                    key = quote(defect.key, safe="")
                    tracker_request(
                        base,
                        f"/bugs/qa-system/{key}/{message.payload['path']}",
                        access_token,
                        "PUT",
                        message.payload["body"],
                    )
                else:
                    result = tracker_request(base, "/bugs", access_token, "POST", message.payload)
                    bug_id = str(UUID(result["id"]))
                    if result["status"] not in {"created", "already-exists"}:
                        raise ValueError("Invalid bug receipt")
                    defect.tracker_work_item_id = bug_id
                    defect.tracker_work_item_url = f"{ui_base}/work-items/{bug_id}"
                    defect.tracker_sync_state = TrackerSyncState.SYNCED
                    events.defect_changed(session, defect, "TRACKER_LINKED", ChangeSource.TRACKER)
                message.sent_at = datetime.now(UTC)
                message.last_error = None
            except Exception as error:
                message.attempts += 1
                message.last_error = str(getattr(error, "code", type(error).__name__))
                if message.attempts == 5 and not defect.tracker_work_item_id:
                    defect.tracker_sync_state = TrackerSyncState.FAILED
                log.warning(
                    "Tracker delivery failed id=%s reason=%s", message.id, message.last_error
                )


def refresh(base: str, access_token: str) -> None:
    with Session(get_engine()) as session, session.begin():
        defects = session.scalars(select(Defect).where(Defect.tracker_work_item_id.is_not(None)))
        for defect in defects:
            try:
                bug = tracker_request(
                    base, f"/work-items/{quote(defect.tracker_work_item_id, safe='')}", access_token
                )
                updated_at = datetime.fromisoformat(bug["updatedAt"])
                if defect.tracker_updated_at and updated_at <= defect.tracker_updated_at:
                    continue
                defect.tracker_updated_at = updated_at
                defect.tracker_status = bug["statusId"]
                defect.tracker_priority = bug.get("priorityId")
                defect.tracker_assignee = bug.get("assigneeId")
                mapping = session.get(TrackerStatusMapping, defect.tracker_status)
                if (
                    mapping
                    and mapping.is_active
                    and mapping.qa_status
                    and mapping.qa_status != defect.status
                    and (not mapping.requires_assignee or defect.tracker_assignee)
                    and defect.status not in {DefectStatus.READY_FOR_TEST, DefectStatus.CLOSED}
                ):
                    session.add(
                        DefectHistory(
                            defect_id=defect.id,
                            author="task-tracker",
                            source=ChangeSource.TRACKER,
                            field="status",
                            old_value=defect.status,
                            new_value=mapping.qa_status,
                        )
                    )
                    previous = defect.status
                    defect.status = mapping.qa_status
                    events.defect_changed(
                        session, defect, "STATUS_CHANGED", ChangeSource.TRACKER, previous
                    )
            except (OSError, KeyError, ValueError) as error:
                log.warning(
                    "Tracker refresh failed defect=%s reason=%s", defect.key, type(error).__name__
                )


def run() -> None:
    sync_tracker = get_settings().tracker_sync_enabled
    kafka = events.producer() if events.enabled() else None
    if not sync_tracker and kafka is None:
        return
    logging.basicConfig(level=logging.INFO)
    if sync_tracker:
        base = endpoint("TRACKER_BASE_URL", {"task-tracker-backend", "localhost", "127.0.0.1"})
        token_url = endpoint("TRACKER_TOKEN_URL", {"keycloak", "localhost", "127.0.0.1"})
        ui_base = endpoint(
            "TRACKER_UI_BASE_URL", {"localhost", "127.0.0.1", os.getenv("TRACKER_UI_HOST", "")}
        )
    while True:
        if sync_tracker:
            try:
                deliver(
                    base, ui_base, token(token_url, "TRACKER_CLIENT_ID", "TRACKER_CLIENT_SECRET")
                )
                refresh(base, token(token_url, "RM_CLIENT_ID", "RM_CLIENT_SECRET"))
            except Exception as error:
                log.warning("Tracker synchronization postponed reason=%s", type(error).__name__)
        if kafka is not None:
            try:
                events.publish(kafka)
            except Exception as error:
                log.warning("Kafka delivery postponed reason=%s", type(error).__name__)
        time.sleep(2)
