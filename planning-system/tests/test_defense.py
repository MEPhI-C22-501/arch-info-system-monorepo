from test_application import call, activate, stable, PID, VID, db, draft, plan
from server import worker
from unittest.mock import MagicMock


def test_defense(client, monkeypatch):
    v = activate(client)
    with db.engine.begin() as c:
        row = db.find(c, "task", stable("task"))
        db.put(
            c,
            "task",
            {
                **row["data"],
                "actualHours": 3.25,
                "sourceRemainingHours": 2.75,
                "remainingHours": 2.75,
            },
            row["portfolio_id"],
            PID,
        )
    call(
        client,
        "PUT",
        f"versions/{VID}/forecast-inputs",
        dict(etc=6, rate=1000, currencyCode="RUB"),
    )
    op = call(
        client,
        "POST",
        f"versions/{VID}/forecasts",
        dict(contentRevision=v["contentRevision"]),
        expected=202,
    )
    f = call(client, "GET", "forecasts/" + op["resultId"])
    assert f["quality"] == "PARTIAL"
    assert f["estimatedTotalCost"] == 9250
    monkeypatch.setenv("TT_BASE_URL", "https://tracker.example")
    monkeypatch.setenv("INTEGRATION_MODE", "real")
    monkeypatch.setattr(worker, "tracker_token", lambda c: "test")
    fake = MagicMock()
    monkeypatch.setattr(worker.httpx, "Client", fake)
    it = "dddddddd-0000-0000-0000-000000000010"
    fake.return_value.__enter__.return_value.get.return_value.json.return_value = [
        dict(
            id=it,
            plannedWorkExternalIds=[stable("logical-feature")],
            name="Demo",
            sourceRevision=1,
            startDate="2026-10-05",
            endDate="2026-10-09",
            dataAsOf="2026-10-05T00:00:00Z",
        )
    ]
    q = call(client, "GET", f"projects/{PID}/release-context", role="S-07")
    assert q["iterations"][0]["externalIterationId"] == it
    assert (
        q["iterations"][0]["releaseLogicalItemId"]
        == "1370b284-f899-5125-92f6-5941c176a164"
    )
    s = call(
        client,
        "POST",
        f"projects/{PID}/versions",
        dict(baseVersionId=VID, kind="SCENARIO", name="Перенос"),
        expected=201,
    )
    b = draft(s)
    for i in b["items"]:
        if i["type"] == "MILESTONE":
            i["start"] = i["finish"] = "2026-10-12"
        if i["type"] == "RELEASE":
            i["finish"] = "2026-10-12"
    call(client, "PUT", "versions/" + s["id"] + "/draft", b, revision=s["revision"])
    assert plan(client) == v
    for view in ("gantt", "forecast"):
        path = f"workspace?projectId={PID}&view={view}"
        current = call(client, "GET", path + "&selection=active")
        assert (
            current["versionId"] == VID
            and current["forecast"]["estimatedTotalCost"] == 9250
        )
        assert current["versionChoices"] == {"active": 1, "latest": 2}
        alternative = call(client, "GET", path + "&selection=latest")
        assert alternative["versionId"] == s["id"] and alternative["forecast"] is None
        call(client, "GET", path + "&selection=other", expected=422)
    assert (
        call(
            client, "GET", f"workspace?projectId={PID}&view=structure&selection=active"
        )["versionId"]
        == s["id"]
    )
    assert (
        next(
            i
            for i in call(client, "GET", "versions/" + s["id"])["items"]
            if i["type"] == "MILESTONE"
        )["finish"]
        == "2026-10-12"
    )
    from test_application import PORT

    batch = call(
        client, "POST", "exports", {"portfolioId": PORT}, role="S-06", expected=202
    )
    rows = call(client, "GET", "exports/" + batch["batchId"] + "/rows", role="S-06")
    assert any(r["entityType"] == "forecast" for r in rows["items"])


def test_fractional_rate(client):
    v = activate(client)
    call(
        client,
        "PUT",
        f"versions/{VID}/forecast-inputs",
        dict(etc=1.25, rate=1000.02, currencyCode="RUB"),
    )
    op = call(
        client,
        "POST",
        f"versions/{VID}/forecasts",
        dict(contentRevision=v["contentRevision"]),
        expected=202,
    )
    result = call(client, "GET", "forecasts/" + op["resultId"])
    assert result["estimatedTotalCost"] == 13250.27
    assert result["budgetAdjustment"] == -4749.73


def test_old_forecast_export(client):
    from test_application import PORT

    v = activate(client)
    op = call(
        client,
        "POST",
        f"versions/{VID}/forecasts",
        dict(contentRevision=v["contentRevision"]),
        expected=202,
    )
    with db.engine.begin() as c:
        old = db.find(c, "forecast", op["resultId"])["data"]
        db.put(
            c,
            "forecast",
            {**old, "estimatedTotalCost": 13250.265, "budgetAdjustment": -4749.735},
            PORT,
            PID,
        )
    batch = call(
        client, "POST", "exports", {"portfolioId": PORT}, role="S-06-cost", expected=202
    )
    rows = call(
        client, "GET", "exports/" + batch["batchId"] + "/rows", role="S-06-cost"
    )
    f = next(r["data"] for r in rows["items"] if r["entityId"] == old["id"])
    assert f["estimatedTotalCost"] == 13250.27 and f["budgetAdjustment"] == -4749.73
    with db.engine.connect() as c:
        assert (
            db.find(c, "forecast", old["id"])["data"]["estimatedTotalCost"] == 13250.265
        )


def test_invalid_export_reports_path_without_values(client, caplog):
    from test_application import PORT

    activate(client)
    with db.engine.begin() as c:
        row = db.all_rows(c, "availability", PORT)[0]["data"]
        db.put(c, "availability", {**row, "date": "invalid-private-value"}, PORT)
    batch = call(
        client, "POST", "exports", {"portfolioId": PORT}, role="S-06", expected=202
    )
    response = call(
        client,
        "GET",
        "exports/" + batch["batchId"] + "/rows",
        role="S-06",
        expected=422,
    )
    assert "data.date" in response["message"]
    assert "invalid-private-value" not in str(response) + caplog.text
