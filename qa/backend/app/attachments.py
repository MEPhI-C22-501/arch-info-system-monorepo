"""QA attachment metadata stays in PostgreSQL and file content stays in S3."""

import hashlib
import os
import uuid
from datetime import UTC, datetime
from pathlib import PurePath
from urllib.parse import quote, urlsplit

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, Form, Response, UploadFile
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import Principal, Role, require_roles
from app.config import get_settings
from app.db import get_session
from app.errors import ApiError, not_found, validation_failed
from app.models import Attachment, Defect, RunResult, TestCase, TestStep
from app.models.enums import AttachmentOwner
from app.schemas import ApiModel

router = APIRouter(prefix="/attachments", tags=["attachments"])
readers = require_roles(Role.VIEWER, Role.TESTER, Role.AUTOMATION, Role.LEAD, Role.ADMIN)
editors = require_roles(Role.TESTER, Role.AUTOMATION, Role.LEAD)
MAX_BYTES = 20 * 1024 * 1024
OWNERS = {
    AttachmentOwner.CASE: TestCase,
    AttachmentOwner.STEP: TestStep,
    AttachmentOwner.RUN_RESULT: RunResult,
    AttachmentOwner.DEFECT: Defect,
}


class AttachmentMetadata(ApiModel):
    id: uuid.UUID
    owner_kind: AttachmentOwner
    owner_id: uuid.UUID
    file_name: str
    content_type: str
    size_bytes: int
    checksum: str
    uploaded_at: datetime


def store(env: str):
    endpoint = os.getenv(env, "")
    url = urlsplit(endpoint)
    local = get_settings().app_env == "development" and url.hostname in {
        "minio",
        "localhost",
        "127.0.0.1",
    }
    if (
        not url.hostname
        or url.username
        or url.password
        or not (url.scheme == "https" or (url.scheme == "http" and local))
    ):
        raise ApiError(503, "STORAGE_UNAVAILABLE", "Хранилище вложений недоступно")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=os.getenv("AWS_REGION", "us-east-1"),
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=3,
            read_timeout=10,
        ),
    )


@router.post("", response_model=AttachmentMetadata, status_code=201)
def upload(
    file: UploadFile,
    owner_kind: AttachmentOwner = Form(alias="ownerKind"),
    owner_id: uuid.UUID = Form(alias="ownerId"),
    principal: Principal = Depends(editors),
    session: Session = Depends(get_session),
):
    owner = session.scalar(
        select(OWNERS[owner_kind]).where(OWNERS[owner_kind].id == owner_id).with_for_update()
    )
    if owner is None:
        raise not_found("Запись для вложения")
    if (
        owner_kind == AttachmentOwner.RUN_RESULT
        and owner.assignee not in (None, principal.subject)
        and not principal.has_any(Role.LEAD)
    ):
        raise ApiError(403, "PERMISSION_DENIED", "Результат назначен другому тестировщику")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "Вложение больше 20 МБ")
    name = PurePath((file.filename or "").replace("\\", "/")).name
    if not data or not name or any(ord(char) < 32 for char in name):
        raise validation_failed([{"field": "file", "reason": "invalid_attachment"}])
    attachment = Attachment(
        id=uuid.uuid4(),
        owner_kind=owner_kind,
        owner_id=owner_id,
        file_name=name,
        content_type="application/octet-stream",
        size_bytes=len(data),
        object_key=f"attachments/{uuid.uuid4()}",
        checksum=hashlib.sha256(data).hexdigest(),
        uploaded_by=principal.subject,
        uploaded_at=datetime.now(UTC),
    )
    session.add(attachment)
    session.flush()
    try:
        client = store("S3_ENDPOINT")
        bucket = os.environ["S3_BUCKET"]
        client.put_object(
            Bucket=bucket,
            Key=attachment.object_key,
            Body=data,
            ContentType=attachment.content_type,
            ContentDisposition=f"attachment; filename*=UTF-8''{quote(name, safe='')}",
        )
    except (BotoCoreError, ClientError, KeyError):
        raise ApiError(503, "STORAGE_UNAVAILABLE", "Не удалось сохранить вложение") from None
    try:
        session.commit()
    except Exception:
        try:
            client.delete_object(Bucket=bucket, Key=attachment.object_key)
        except (BotoCoreError, ClientError):
            pass
        raise
    return AttachmentMetadata.model_validate(attachment)


@router.get(
    "/{id}", status_code=302, response_class=RedirectResponse, dependencies=[Depends(readers)]
)
def download(id: uuid.UUID, session: Session = Depends(get_session)) -> RedirectResponse:
    attachment = session.get(Attachment, id)
    if attachment is None or attachment.deleted_at is not None:
        raise not_found("Вложение")
    try:
        endpoint = "S3_PUBLIC_ENDPOINT" if os.getenv("S3_PUBLIC_ENDPOINT") else "S3_ENDPOINT"
        location = store(endpoint).generate_presigned_url(
            "get_object",
            Params={
                "Bucket": os.environ["S3_BUCKET"],
                "Key": attachment.object_key,
            },
            ExpiresIn=300,
        )
    except (BotoCoreError, ClientError, KeyError):
        raise ApiError(503, "STORAGE_UNAVAILABLE", "Не удалось открыть вложение") from None
    return RedirectResponse(location, status_code=302, headers={"Cache-Control": "no-store"})


@router.delete("/{id}", status_code=204)
def delete(
    id: uuid.UUID, principal: Principal = Depends(editors), session: Session = Depends(get_session)
) -> Response:
    attachment = session.scalar(select(Attachment).where(Attachment.id == id).with_for_update())
    if attachment is None or attachment.deleted_at is not None:
        raise not_found("Вложение")
    if attachment.uploaded_by != principal.subject:
        raise ApiError(403, "PERMISSION_DENIED", "Вложение может удалить его автор")
    attachment.deleted_at = datetime.now(UTC)
    session.commit()
    return Response(status_code=204)
