"""Run against a dedicated standalone Compose project with compose.integrations.yaml."""
import json
import os
import subprocess
import time
import urllib.request
import uuid


def compose(*args, **options):
    return subprocess.run(["docker", "compose", *args], check=True, **options)


def api(path, token, body=None):
    request = urllib.request.Request(
        os.environ["TRACKER_API_URL"].rstrip("/") + "/api/v1" + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        data = response.read()
        return json.loads(data) if data else None


def main():
    admin, testing = os.environ["TRACKER_ADMIN_TOKEN"], os.environ["TRACKER_TESTING_TOKEN"]
    project = os.environ["COMPOSE_PROJECT_NAME"]
    if not project or "broker" not in compose("ps", "--status", "running", "--services",
                                              capture_output=True, text=True).stdout.splitlines():
        raise RuntimeError("Start the dedicated integration stand and its broker first")
    api("/admin/outbox", admin)
    try:
        compose("stop", "broker")
        bug = api("/bugs", testing, {"externalSource": "qa-system", "externalDefectId": str(uuid.uuid4()),
                  "title": "Outbox recovery", "description": "Broker unavailable", "severity": "low",
                  "environment": "demo", "testCaseUrl": "https://example.org/cases/outbox"})
        deadline = time.monotonic() + 275
        while time.monotonic() < deadline:
            events = api("/admin/outbox", admin)
            dead = next((row for row in events if row["aggregate_id"] == bug["id"]
                         and row["state"] == "DEAD" and row["attempts"] == 5), None)
            if dead:
                break
            time.sleep(3)
        else:
            raise RuntimeError("Outbox did not reach DEAD after five attempts")
    finally:
        compose("start", "broker")
    event_id = str(uuid.UUID(dead["id"]))
    api("/admin/outbox/" + event_id + "/retry", admin, {})
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        state = compose("exec", "-T", "postgres", "psql", "-At", "-U", "task_tracker", "-c",
                        f"SELECT state FROM event_outbox WHERE id='{event_id}'", capture_output=True, text=True)
        if state.stdout.strip() == "SENT":
            break
        time.sleep(2)
    else:
        raise RuntimeError("Retried event did not reach SENT")
    consumed = compose("exec", "-T", "broker", "/opt/kafka/bin/kafka-console-consumer.sh",
                       "--bootstrap-server", "broker:9092", "--topic", "task-tracker.events.v1",
                       "--from-beginning", "--timeout-ms", "5000", capture_output=True, text=True, timeout=30)
    if not any(json.loads(line).get("eventId") == event_id for line in consumed.stdout.splitlines() if line.strip()):
        raise RuntimeError("Acknowledged event missing from Kafka")
    print(json.dumps({"project": project, "eventId": event_id, "attemptsBeforeRetry": 5,
                      "state": "SENT", "receivedFromKafka": True}))


if __name__ == "__main__":
    main()
