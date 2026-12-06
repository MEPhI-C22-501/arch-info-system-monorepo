"""Publish committed QA events through the existing outbox."""

import json
import logging
import os
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import Environment, OutboxMessage, TestPlan
from app.models.enums import OutboxKind

log = logging.getLogger(__name__)
RUN_TOPIC = "dev.qa.test-run.v1"
DEFECT_TOPIC = "dev.qa.defect.v1"


def enabled():
    return bool(os.getenv("QA_KAFKA_BOOTSTRAP"))


def enqueue(session, topic, event_type, key, payload, occurred_at=None):
    event_id = uuid4()
    occurred_at = occurred_at or datetime.now(UTC)
    session.add(
        OutboxMessage(
            id=event_id,
            kind=OutboxKind.KAFKA_EVENT,
            destination=topic,
            partition_key=str(key),
            created_at=occurred_at,
            payload={
                "eventId": str(event_id),
                "eventType": event_type,
                "schemaVersion": 1,
                "occurredAt": occurred_at.isoformat(),
                "producer": "qa-system",
                "correlationId": str(key),
                "payload": payload,
            },
        )
    )


def defect_changed(session, defect, change, source, previous=None, run=None):
    if not enabled():
        return
    plan = session.get(TestPlan, defect.plan_id) if defect.plan_id else None
    environment = session.get(Environment, defect.environment_id)
    enqueue(
        session,
        DEFECT_TOPIC,
        "DefectChanged",
        defect.id,
        {
            "defectId": str(defect.id),
            "defectKey": defect.key,
            "change": change,
            "origin": defect.origin,
            "status": defect.status,
            "previousStatus": previous,
            "severity": defect.severity,
            "priority": defect.proposed_priority,
            "reopenCount": defect.reopen_count,
            "trackerWorkItemId": defect.tracker_work_item_id,
            "trackerStatus": defect.tracker_status,
            "testCaseId": str(defect.test_case_id) if defect.test_case_id else None,
            **({"runId": str(run.id)} if run else {}),
            "planId": str(plan.id) if plan else None,
            "trackerIterationId": plan.tracker_iteration_id if plan else None,
            "planningReleaseId": plan.planning_release_id if plan else None,
            "statusSource": source,
            "epicRef": defect.epic_ref,
            "environment": environment.code if environment else None,
        },
    )


def producer():
    from confluent_kafka import Producer

    return Producer(
        {
            "bootstrap.servers": os.environ["QA_KAFKA_BOOTSTRAP"],
            "security.protocol": "SASL_SSL",
            "ssl.ca.location": os.environ["QA_KAFKA_CA"],
            "sasl.mechanism": "PLAIN",
            "sasl.username": "qa",
            "sasl.password": os.environ["QA_KAFKA_PASSWORD"],
            "acks": "all",
            "message.timeout.ms": 5000,
        }
    )


def publish(client):
    with Session(get_engine()) as session, session.begin():
        messages = session.scalars(
            select(OutboxMessage)
            .where(OutboxMessage.kind == OutboxKind.KAFKA_EVENT, OutboxMessage.sent_at.is_(None))
            .order_by(OutboxMessage.created_at, OutboxMessage.id)
            .limit(25)
            .with_for_update()
        )
        for message in messages:
            delivery = []
            client.produce(
                message.destination,
                key=message.partition_key,
                value=json.dumps(message.payload),
                on_delivery=lambda error, _: delivery.append(error),
            )
            if client.flush(6) or delivery != [None]:
                message.attempts += 1
                message.last_error = "Kafka delivery failed"
                log.warning("Kafka event remains queued id=%s", message.id)
                break
            message.sent_at = datetime.now(UTC)
            message.last_error = None
