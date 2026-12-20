"""Pull a CI-approved main revision into the existing HTTP Compose project on the VM."""

import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

REPO = "MEPhI-C22-501/arch-info-system-monorepo"
REMOTE = f"https://github.com/{REPO}.git"
ROOT = Path("/opt/arch-info")
CD = ROOT / "cd"
DATABASES = ("keycloak", "reference-manager", "task-tracker", "planning", "qa", "reports")
# Only application processes are replaced. Bootstrap and seed containers stay intact.
GROUPS = (
    ("reference-manager", "reference-manager-ui"),
    ("task-tracker-backend", "task-tracker-frontend"),
    ("planning-api", "planning-worker"),
    ("qa-api", "qa-worker", "qa-frontend"),
    ("reports-api", "reports-events", "reports-jobs", "reports-load-planning",
     "reports-load-profiles", "reports-load-qa", "reports-load-tracker"),
)
BUILD = ("keycloak-bootstrap", "reference-manager", "reference-manager-ui", "task-tracker-backend",
         "task-tracker-frontend", "planning-api", "qa-api", "qa-frontend", "reports-api")
MIGRATIONS = ("keycloak-bootstrap", "reference-manager-migrations", "reference-manager-db-role", "qa-migrations")


def github(path):
    request = Request(f"https://api.github.com/repos/{REPO}/{path}", headers={
        "Accept": "application/vnd.github+json", "User-Agent": "arch-info-demo-cd",
    })
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def head():
    result = subprocess.check_output(
        ["git", "ls-remote", "--exit-code", REMOTE, "refs/heads/main"], text=True, timeout=45
    )
    sha, ref = result.split()
    if ref != "refs/heads/main" or not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Invalid main revision")
    return sha


def approved(sha):
    # Fail closed on missing, incomplete, cancelled, failed or stale workflow results.
    page = github(f"actions/runs?event=push&branch=main&head_sha={sha}&per_page=100")
    runs = page["workflow_runs"]
    if not runs or len(runs) != page["total_count"]:
        return False
    if any(run["head_sha"] != sha or run["head_branch"] != "main" or run["event"] != "push"
           or run["head_repository"]["full_name"] != REPO or run["conclusion"] != "success"
           or run["status"] != "completed" for run in runs):
        return False
    ci = [r for r in runs if r["path"] == ".github/workflows/ci.yml"]
    if len(ci) != 1:
        return False
    jobs = github(f"actions/runs/{ci[0]['id']}/jobs?filter=latest&per_page=100")["jobs"]
    passed = {j["name"] for j in jobs if j["conclusion"] == "success" and j["head_sha"] == sha}
    return {"infra / demo", "infra / config", "infra / security / scan", "release / ready"} <= passed


def config():
    return json.loads(subprocess.check_output(["./dc", "config", "--format", "json"]))


def prepare(directory, sha):
    # The site owns the gateway, credentials and HTTP adaptations. Never use demo defaults.
    subprocess.run(["python3", CD / "http-prepare.py", directory], check=True, umask=0o022)
    stand = directory / ".stand"
    if (stand / ".env").read_bytes() != Path("current/.stand/.env").read_bytes():
        raise ValueError("Site credentials changed")
    os.environ["ARCH_RELEASE_DIR"] = str(directory)
    services = config()["services"]
    tags = {services[key]["image"]: f"arch-cd-{key}:git-{sha}" for key in BUILD}
    overrides = {name: {"image": tags[service["image"]]}
                 for name, service in services.items() if service.get("image") in tags}
    for name in ("qa-api", "qa-worker", "qa-migrations", "qa-seed"):
        overrides[name]["environment"] = {"TRACKER_UI_HOST": os.environ["STAND_HOST"]}
    for name in ("planning-api", "planning-worker"):
        overrides[name]["environment"] = {"PLANNING_RELEASE_SHA": sha}
    # Keep the actual MinIO image when invoking ./dc for subsequent maintenance.
    minio = subprocess.check_output(
        ["docker", "inspect", "-f", "{{.Config.Image}}", "arch-info-stand-minio-1"], text=True
    ).strip()
    for name in ("minio", "minio-bootstrap"):
        overrides[name] = {"image": minio}
    (stand / "images.json").write_text(json.dumps({"services": overrides}))
    model = config()
    services = model["services"]
    ports = {(key, int(p["published"])) for key, s in services.items() for p in s.get("ports", [])}
    if model["name"] != "arch-info-stand" or ports != {
        ("gateway", p) for p in (80, 3000, 8081, 8084, 8085, 8091, 8095)
    }:
        raise ValueError("Unexpected project or published ports")
    if services["keycloak"]["environment"]["KC_HOSTNAME"] != f"http://{os.environ['STAND_HOST']}:8081":
        raise ValueError("Wrong public issuer host")
    for name, service in services.items():
        if "localdemo" in str(service.get("environment")):
            raise ValueError(f"Local defaults in {name}")
        for mount in service.get("volumes", []):
            if mount["type"] == "bind" and not Path(mount["source"]).exists():
                raise ValueError(f"Missing bind mount for {name}: {mount['target']}")
    return services


def check_disk(gib):
    if shutil.disk_usage(ROOT).free < gib * 1024**3:
        raise RuntimeError(f"Less than {gib} GiB free on the VM")


def backup(sha):
    directory = ROOT / "backups" / f"cd-{sha}-{int(time.time())}"
    directory.mkdir()
    (directory / "previous-release").write_text(str(Path("current").resolve()))
    # Manual hotfix images can differ from the last recorded release.
    with (directory / "running-images").open("wb") as out:
        subprocess.run(["docker", "ps", "--filter", "label=com.docker.compose.project=arch-info-stand",
                        "--format", "{{.Names}} {{.Image}}"], stdout=out, check=True)
    for name in DATABASES:
        dump = directory / f"{name}.dump"
        with dump.open("wb") as out:
            subprocess.run(["./dc", "exec", "-T", name + "-db", "sh", "-ec",
                            'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"'], stdout=out, check=True)
        with dump.open("rb") as data:
            subprocess.run(["./dc", "exec", "-T", name + "-db", "pg_restore", "--file=/dev/null"],
                           stdin=data, stdout=subprocess.DEVNULL, check=True)
    print(f"Backups: {directory}", flush=True)


def rollout(sha, services):
    for name in BUILD:
        check_disk(3)
        subprocess.run(["./dc", "--progress", "plain", "build", name], check=True)
    for name in (*MIGRATIONS, *(n for group in GROUPS for n in group)):
        subprocess.run(["docker", "image", "inspect", services[name]["image"]],
                       check=True, stdout=subprocess.DEVNULL)
    check_disk(2)
    backup(sha)
    if not approved(sha) or head() != sha:
        print("Superseded or no longer green. Leaving running containers untouched.")
        return
    # After migrations even the previous image may be incompatible. Stop on a partial rollout.
    blocked = CD / "needs-review"
    blocked.write_text(sha + "\n")
    for job in MIGRATIONS:
        subprocess.run(["./dc", "run", "--rm", "-T", "--no-deps", "--pull", "never", job], check=True)
    for group in GROUPS:
        subprocess.run(["./dc", "up", "-d", "--no-deps", "--no-build", "--pull", "never",
                        "--wait", "--wait-timeout", "240", *group], check=True)
    for _ in range(30):
        if subprocess.run(["./verify"]).returncode == 0:
            break
        time.sleep(8)
    else:
        raise RuntimeError("VM verification failed")
    link = ROOT / f".current-{sha}"
    link.symlink_to(os.environ["ARCH_RELEASE_DIR"])
    link.replace("current")
    Path("REVISION.tmp").write_text(sha + "\n")
    Path("REVISION.tmp").replace("REVISION")
    blocked.unlink()
    print(f"Deployed and verified {sha}")


def deploy(sha):
    check_disk(5)
    git = ["git", "--git-dir=source.git"]
    subprocess.run([*git, "fetch", "--no-tags", "--depth=1", REMOTE, "refs/heads/main"], check=True)
    if subprocess.check_output([*git, "rev-parse", "FETCH_HEAD"], text=True).strip() != sha:
        print("Newer main detected before preparation")
        return
    with tempfile.TemporaryDirectory(dir=ROOT / "releases") as tmp:
        stage = Path(tmp)
        with tempfile.TemporaryFile() as archive:
            subprocess.run([*git, "archive", sha], stdout=archive, check=True)
            archive.seek(0)
            subprocess.run(["tar", "-xf", "-", "-C", stage], stdin=archive, umask=0o022, check=True)
        services = prepare(stage, sha)
        release = ROOT / "releases" / f"cd-{sha}-{int(time.time())}"
        stage.rename(release)
    os.environ["ARCH_RELEASE_DIR"] = str(release)
    rollout(sha, services)


def main():
    os.chdir(ROOT)
    os.umask(0o077)
    with open(".update.lock", "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Manual deployment in progress")
            return
        if (CD / "needs-review").exists():
            raise SystemExit("Previous rollout interrupted. Review logs and backups before resuming.")
        pr = github(f"pulls/{int(os.environ['CD_PR'])}")
        if not pr["merged"] or pr["base"]["ref"] != "main" or pr["base"]["repo"]["full_name"] != REPO:
            print("Waiting for the CD pull request to be merged into main")
            return
        sha = head()
        if sha == Path("REVISION").read_text().strip():
            return
        attempted = CD / "attempted"
        if attempted.exists() and attempted.read_text().strip() == sha:
            print(f"Already attempted {sha}. Check the VM log before retrying.")
            return
        if not approved(sha):
            print(f"Waiting for green main CI and release approval for {sha}")
            return
        attempted.write_text(sha + "\n")
        print(f"Preparing {sha}. See logs/cd-{sha}.log", flush=True)
        with (ROOT / "logs" / f"cd-{sha}.log").open("a") as log:
            os.dup2(log.fileno(), 1)
            os.dup2(log.fileno(), 2)
            deploy(sha)


if __name__ == "__main__":
    main()
