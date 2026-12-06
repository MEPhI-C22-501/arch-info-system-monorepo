"""Publish the module-owned OpenAPI files in the shared API catalog."""

import argparse
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "api" / "openapi"
SOURCES = {
    "planning-system/v1/openapi.json": "planning-system/docs/contracts/openapi.json",
    "planning-system/runtime/v1/openapi.json": "planning-system/docs/contracts/runtime.openapi.json",
    "qa/v1/openapi.yaml": "qa/api/openapi/v1/openapi.yaml",
    "reports/v1/openapi.yaml": "reports/api/openapi/v1/openapi.yaml",
    "task-tracker/v1/openapi.yaml": "task-tracker/docs/block-g-api-and-events/openapi.yaml",
}
RM_SOURCE = "reference-manager/backend/api/openapi/v1"
for resource in (
    "absence",
    "assignment",
    "country",
    "currency",
    "employee",
    "grade",
    "health",
    "org_unit",
    "position",
    "profile",
    "project_role",
    "salary",
):
    spec = "currency/v1" if resource == "currency" else resource
    SOURCES[f"reference-manager/{spec}/openapi.yaml"] = f"{RM_SOURCE}/{resource}/openapi.yaml"


def schema_fields(schema, prefix=()):
    if not isinstance(schema, dict):
        return
    for name, child in schema.get("properties", {}).items():
        field = (*prefix, name)
        yield field
        yield from schema_fields(child, field)
    if isinstance(schema.get("items"), dict):
        yield from schema_fields(schema["items"], (*prefix, "[]"))


def unversioned_field_removals(path, baseline):
    import yaml

    previous = subprocess.run(
        ["git", "show", f"{baseline}:{path.relative_to(ROOT)}"],
        cwd=ROOT, capture_output=True, check=False,
    )
    if previous.returncode:
        return []
    before = yaml.safe_load(previous.stdout)
    after = yaml.safe_load(path.read_text())
    old_major = re.match(r"^(\d+)", str(before["info"]["version"]))
    new_major = re.match(r"^(\d+)", str(after["info"]["version"]))
    if old_major and new_major and int(new_major[1]) > int(old_major[1]):
        return []
    old_schemas = before.get("components", {}).get("schemas", {})
    new_schemas = after.get("components", {}).get("schemas", {})
    removed = []
    for name, schema in old_schemas.items():
        new_fields = set(schema_fields(new_schemas.get(name, {})))
        for field in sorted(set(schema_fields(schema)) - new_fields):
            removed.append(f"{path.relative_to(ROOT)}: {name}.{'.'.join(field)}")
    return removed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Report stale copies without writing")
    parser.add_argument("--base", help="Reject removed fields unless the major version increased")
    args = parser.parse_args()
    if args.base:
        subprocess.run(["git", "rev-parse", "--verify", f"{args.base}^{{commit}}"], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)

    stale = []
    removed = []
    for name, source in sorted(SOURCES.items()):
        destination = CATALOG / name
        expected = (ROOT / source).read_bytes()
        if args.base and destination.is_file():
            removed.extend(unversioned_field_removals(destination, args.base))
        if destination.is_file() and destination.read_bytes() == expected:
            continue
        if args.check:
            stale.append(f"{destination.relative_to(ROOT)} (source: {source})")
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(expected)
            print(f"Updated {destination.relative_to(ROOT)}")

    if removed:
        print("Increase the major version when removing schema fields:")
        print("\n".join(removed))
    if stale:
        print("Run python3 api/sync-specs.py to update:")
        print("\n".join(stale))
    return 1 if stale or removed else 0


if __name__ == "__main__":
    raise SystemExit(main())
