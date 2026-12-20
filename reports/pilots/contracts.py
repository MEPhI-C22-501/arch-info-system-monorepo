"""Validate against the owner's OpenAPI, without maintaining a second schema."""
import math
import os
from fractions import Fraction
from functools import lru_cache
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator, FormatChecker, ValidationError, validators
from adapters import Rejected


def _decimal_multiple_of(validator, step, value, schema):
    # A float quotient such as 0.29 / 0.01 can be just below an integer.
    # Preserve the decimal step without rounding the payload or using a tolerance.
    if isinstance(step, float):
        step = Fraction(str(step))
        if isinstance(value, float):
            if not math.isfinite(value):
                yield ValidationError("Expected a finite number")
                return
            value = Fraction(str(value))
    yield from Draft202012Validator.VALIDATORS["multipleOf"](validator, step, value, schema)


TrackerValidator = validators.extend(Draft202012Validator, {"multipleOf": _decimal_multiple_of})


@lru_cache
def tracker_validator(name):
    configured = os.getenv("REPORTS_TRACKER_CONTRACT")
    if configured:
        path = Path(configured)
    else:
        parents = Path(__file__).resolve().parents
        if len(parents) < 3:
            raise Rejected("TRACKER_CONTRACT_PATH_REQUIRED")
        path = parents[2] / "api/openapi/task-tracker/v1/openapi.yaml"
    document = yaml.safe_load(path.read_text())
    schema = {"$ref": "#/components/schemas/" + name, "components": document["components"]}
    return TrackerValidator(schema, format_checker=FormatChecker())


def validate_tracker(name, item):
    try:
        tracker_validator(name).validate(item)
    except ValidationError:
        raise Rejected("TRACKER_CONTRACT_VIOLATION") from None
