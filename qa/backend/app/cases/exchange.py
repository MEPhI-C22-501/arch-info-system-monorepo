"""Import and export the editable fields of a test case and its ordered steps."""

import csv
import io
import json
from pathlib import Path
from typing import Literal
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from fastapi import Response
from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager

from app.auth import Principal
from app.cases.schemas import CaseFilter, TestCase, TestCaseInput
from app.cases.service import CURRENT_VERSION, filter_clauses, insert_case
from app.errors import ApiError, validation_failed
from app.models import TestCase as CaseRow
from app.models import TestCaseVersion
from app.schemas import ApiModel

MAX_SIZE = 8 * 1024 * 1024
MAX_ROWS = 5_000
CSV = "text/csv"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
COLUMNS = (
    "module",
    "title",
    "description",
    "preconditions",
    "priority",
    "severity",
    "type",
    "automated",
    "autotestKey",
    "featureRef",
    "epicRef",
    "requirementRef",
    "steps",
)


class CaseExport(ApiModel):
    format: Literal["csv", "xlsx"]
    filter: CaseFilter | None = None


def export_cases(session: Session, data: CaseExport) -> Response:
    rows = session.scalars(
        select(CaseRow)
        .join(TestCaseVersion, CURRENT_VERSION)
        .where(*filter_clauses(session, data.filter or CaseFilter()))
        .options(contains_eager(CaseRow.current).selectinload(TestCaseVersion.steps))
        .order_by(CaseRow.key, CaseRow.id)
        .limit(MAX_ROWS + 1)
    )
    values = [COLUMNS]
    for row in rows:
        case = TestCase.model_validate(row).model_dump(mode="json", by_alias=True)
        case["steps"] = json.dumps(
            [
                {"action": step["action"], "expectedResult": step["expectedResult"]}
                for step in case["steps"]
            ],
            ensure_ascii=False,
        )
        values.append(tuple(case[field] if case[field] is not None else "" for field in COLUMNS))
    if len(values) > MAX_ROWS + 1:
        raise ApiError(413, "TOO_MANY_CASES", "Уточните фильтр выгрузки")
    if data.format == "csv":
        out = io.StringIO(newline="")
        csv.writer(out).writerows(
            [
                [
                    (
                        "'" + value
                        if isinstance(value, str)
                        and value.replace("\ufeff", "").lstrip().startswith(("=", "+", "-", "@"))
                        else value
                    )
                    for value in row
                ]
                for row in values
            ]
        )
        content, media = out.getvalue().encode("utf-8-sig"), CSV
    else:
        out = io.BytesIO()
        book = Workbook()
        for values_row in values:
            book.active.append(values_row)
            for cell in book.active[book.active.max_row]:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
        book.save(out)
        content, media = out.getvalue(), XLSX
    return Response(
        content,
        media_type=media,
        headers={
            "Content-Disposition": f'attachment; filename="test-cases.{data.format}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


def read_rows(filename: str, raw: bytes) -> list:
    if len(raw) > MAX_SIZE:
        raise ApiError(413, "FILE_TOO_LARGE", "Файл больше 8 МБ")
    from itertools import islice

    suffix = Path(filename).suffix.lower()
    try:
        if suffix == ".csv":
            return list(
                islice(csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline="")), MAX_ROWS + 2)
            )
        if suffix == ".xlsx":
            with ZipFile(io.BytesIO(raw)) as archive:
                if sum(member.file_size for member in archive.infolist()) > 32 * 1024 * 1024:
                    raise ApiError(413, "FILE_TOO_LARGE", "Таблица слишком велика после распаковки")
            book = load_workbook(io.BytesIO(raw), read_only=True, keep_links=False)
            try:
                return list(islice(book.active.values, MAX_ROWS + 2))
            finally:
                book.close()
    except (
        UnicodeError,
        csv.Error,
        InvalidFileException,
        BadZipFile,
        ValueError,
        KeyError,
        ParseError,
        AttributeError,
    ):
        raise validation_failed([{"field": "file", "reason": "invalid_spreadsheet"}]) from None
    raise validation_failed([{"field": "file", "reason": "expected_csv_or_xlsx"}])


def import_cases(
    session: Session, filename: str, raw: bytes, apply: bool, principal: Principal
) -> dict:
    rows = read_rows(filename, raw)
    if len(rows) > MAX_ROWS + 1:
        raise ApiError(413, "TOO_MANY_CASES", "Не более 5000 строк с данными")
    fields = rows[0] if rows else []
    if (
        len(set(fields)) != len(fields)
        or not set(fields) <= set(COLUMNS)
        or not {"module", "title"} <= set(fields)
    ):
        raise validation_failed([{"field": "file", "reason": "invalid_columns"}])
    created, rejected, errors = 0, 0, []
    transaction = session.begin_nested()
    for number, row in enumerate(rows[1:], 2):
        if not any(value is not None and value != "" for value in row):
            continue
        payload = {
            field: value for field, value in zip(fields, row) if value is not None and value != ""
        }
        try:
            if len(row) != len(fields):
                raise ValueError("column_count")
            if "steps" in payload:
                payload["steps"] = json.loads(payload["steps"])
            with session.begin_nested():
                insert_case(session, TestCaseInput.model_validate(payload), principal)
            created += 1
        except (ApiError, ValidationError, ValueError, TypeError) as error:
            rejected += 1
            if isinstance(error, ApiError) and error.errors:
                errors.extend({**problem, "row": number} for problem in error.errors)
            else:
                errors.append(
                    {
                        "row": number,
                        "field": "file",
                        "reason": getattr(error, "code", "invalid_row"),
                    }
                )
    applied = apply and not rejected
    if applied:
        transaction.commit()
        session.commit()
    else:
        transaction.rollback()
    return {
        "applied": applied,
        "created": created if not rejected or not apply else 0,
        "updated": 0,
        "rejected": rejected,
        "errors": errors,
    }
