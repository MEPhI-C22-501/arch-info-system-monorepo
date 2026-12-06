#!/usr/bin/env python3
"""Проверяет, что файлы каталога существуют, а примеры схем валидны или намеренно невалидны."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import jsonschema
import yaml

ROOT = Path(__file__).resolve().parents[2]


def validate_realm() -> None:
    realm = json.loads((ROOT / "infra/keycloak/realm/desired.json").read_text())
    clients = {client["clientId"]: client for client in realm["clients"]}
    if len(clients) != len(realm["clients"]):
        raise SystemExit("повторяются клиенты Keycloak")
    directory_permissions = {
        "reference-manager-provisioner": {"manage-users", "query-users", "view-realm", "view-users"},
        "reports-directory": {"view-clients", "view-users"},
    }
    for client_id, client in clients.items():
        if client.get("directAccessGrantsEnabled") or client.get("implicitFlowEnabled"):
            raise SystemExit(f"{client_id}: включён небезопасный поток входа")
        if client.get("publicClient") and (
            client.get("pkce") != "S256"
            or client.get("serviceAccountsEnabled")
        ):
            raise SystemExit(f"{client_id}: публичный клиент должен использовать PKCE S256")
        if "secret" in client or (client.get("serviceAccountsEnabled") and not client.get("secretEnv")):
            raise SystemExit(f"{client_id}: секрет служебного клиента должен поступать из среды")
        for field in ("clientRoles", "demoClientRoles", "scopeRoles"):
            for target, granted in client.get(field, {}).items():
                if target not in clients or set(granted) - set(clients[target].get("roles", [])):
                    raise SystemExit(f"{client_id}: неизвестное назначение ролей {target}")
        if set(client.get("realmManagementRoles", [])) - directory_permissions.get(client_id, set()):
            raise SystemExit(f"{client_id}: расширились административные права")


def main() -> None:
    validate_realm()
    catalog = yaml.safe_load((ROOT / "infra/contracts/catalog.yaml").read_text(encoding="utf-8"))
    missing = []
    for item in catalog["apis"]:
        path = ROOT / item["path"]
        if item["implementation"] == "file-missing":
            if path.exists():
                raise SystemExit(f"ожидалось отсутствие {path}")
            continue
        if not path.exists():
            missing.append(str(path))
            continue
        version = yaml.safe_load(path.read_text(encoding="utf-8"))["info"]["version"]
        if str(item["version"]) != str(version):
            raise SystemExit(f"{item['id']}: версия каталога отличается от OpenAPI ({version})")
    if missing:
        raise SystemExit("нет файлов:\n" + "\n".join(missing))

    for event in catalog["events"]:
        for schema_path in event.get("schemas", []):
            schema = json.loads((ROOT / schema_path).read_text(encoding="utf-8"))
            jsonschema.Draft202012Validator.check_schema(schema)
            for event_type in event.get("types", []):
                if event_type not in schema.get("$defs", {}):
                    raise SystemExit(f"{event['topic']}: нет схемы события {event_type}")

    envelope = json.loads((ROOT / "infra/contracts/schemas/envelope.schema.json").read_text(encoding="utf-8"))
    dlq = json.loads((ROOT / "infra/contracts/schemas/dlq.schema.json").read_text(encoding="utf-8"))
    examples = ROOT / "infra/contracts/schemas/examples"
    jsonschema.validate(json.loads((examples / "envelope.valid.json").read_text()), envelope)
    jsonschema.validate(json.loads((examples / "dlq.valid.json").read_text()), dlq)
    for name, schema in (("envelope.invalid.json", envelope), ("dlq.invalid.json", dlq)):
        try:
            jsonschema.validate(json.loads((examples / name).read_text()), schema)
        except jsonschema.ValidationError:
            continue
        raise SystemExit(f"{name} неожиданно прошёл схему")
    print("contracts ok")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(error, file=sys.stderr)
        sys.exit(1)
