"""Check release and milestone IDs in Planning, and iteration IDs in Task Tracker."""

import os
from urllib.error import HTTPError
from urllib.parse import urlencode
from uuid import UUID

from app.defects.tracker import endpoint, token, tracker_request
from app.errors import ApiError, validation_failed
from app.models import TestPlan


def identifier(value: str, field: str) -> str:
    try:
        return str(UUID(value))
    except ValueError:
        raise validation_failed([{"field": field, "reason": "invalid_uuid"}]) from None


def verify_references(plan: TestPlan) -> bool:
    has_planning = any(
        (
            plan.planning_project_id,
            plan.planning_release_id,
            plan.planning_milestone_id,
            plan.planning_plan_version_id,
        )
    )
    has_tracker = bool(plan.tracker_iteration_id)
    if not (has_planning or has_tracker):
        return False
    if has_planning and not os.getenv("PLANNING_BASE_URL"):
        return False
    if not has_planning and has_tracker and not os.getenv("TRACKER_BASE_URL"):
        return False
    source_field = "planningProjectId" if has_planning else "trackerIterationId"
    project_iterations = None
    try:
        url = endpoint("RM_TOKEN_URL", {"keycloak", "localhost", "127.0.0.1"})
        access_token = token(url, "RM_CLIENT_ID", "RM_CLIENT_SECRET")
        if has_planning:
            if not plan.planning_project_id:
                raise validation_failed([{"field": "planningProjectId", "reason": "required"}])
            base = endpoint("PLANNING_BASE_URL", {"planning-api", "localhost", "127.0.0.1"})
            project = identifier(plan.planning_project_id, "planningProjectId")
            path = f"/projects/{project}/release-context"
            if plan.planning_plan_version_id:
                version = identifier(plan.planning_plan_version_id, "planningPlanVersionId")
                path += "?" + urlencode({"planVersionId": version})
            context = tracker_request(base, path, access_token)
            for value, kind, field in (
                (plan.planning_release_id, "RELEASE", "planningReleaseId"),
                (plan.planning_milestone_id, "MILESTONE", "planningMilestoneId"),
            ):
                if value and not any(
                    item["type"] == kind and item["logicalItemId"] == value
                    for item in context["items"]
                ):
                    raise validation_failed([{"field": field, "reason": "not_found"}])
            plan.planning_plan_version_id = context["planVersionId"]
            project_iterations = context.get("iterations")
        if has_tracker:
            source_field = "trackerIterationId"
            iteration = identifier(plan.tracker_iteration_id, source_field)
            if project_iterations is not None:
                available = {
                    row["externalIterationId"]
                    for row in project_iterations
                    if not plan.planning_release_id
                    or row.get("releaseLogicalItemId") == plan.planning_release_id
                }
            else:
                if not os.getenv("TRACKER_BASE_URL"):
                    return False
                base = endpoint(
                    "TRACKER_BASE_URL", {"task-tracker-backend", "localhost", "127.0.0.1"}
                )
                available = {
                    row["id"] for row in tracker_request(base, "/iterations", access_token)
                }
            if iteration not in available:
                raise validation_failed([{"field": source_field, "reason": "not_found"}])
    except HTTPError as error:
        if error.code in {404, 409}:
            raise validation_failed([{"field": source_field, "reason": "not_found"}]) from None
        raise ApiError(503, "SOURCE_UNAVAILABLE", "Источник ссылок временно недоступен") from None
    except (OSError, KeyError, ValueError):
        raise ApiError(503, "SOURCE_UNAVAILABLE", "Источник ссылок временно недоступен") from None
    return not (has_planning and has_tracker and project_iterations is None)
