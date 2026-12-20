"""Build the stand images from Compose on a GitHub runner. No VM configuration is read."""

import argparse
import ipaddress
import json
import os
from pathlib import Path
import subprocess
import tempfile

from deploy import IMAGES, PACKAGE, REPO, labels, resolve, tag


def build_plan(host, sha):
    issuer = f"http://{ipaddress.IPv4Address(host)}:8081/realms/arch-info-system"
    # Runtime variables, volumes and secrets must not be passed to the image builders.
    args = {
        "task-tracker-frontend": {"VITE_OIDC_AUTHORITY": issuer},
        "reports-api": {"VITE_OIDC_ISSUER": issuer, "VITE_OIDC_CLIENT_ID": "reports"},
    }
    compose = json.loads(subprocess.check_output([
        "docker", "compose", "-f", "compose.yaml", "-f", "compose.modules.yaml",
        "--profile", "modules", "config", "--format", "json",
    ]))
    targets = {}
    for name in IMAGES:
        build = compose["services"][name]["build"]
        context = Path(build["context"]).relative_to(Path.cwd())
        dockerfile = build.get("dockerfile", "Dockerfile")
        if not (context / dockerfile).is_file():
            raise ValueError(f"Missing Dockerfile for {name}")
        targets[name] = {
            "context": str(context),
            "dockerfile": dockerfile,
            "platforms": ["linux/amd64"],
            "tags": [tag(name, sha)],
            "labels": labels(name, sha, host),
            "args": args.get(name, {}),
        }
    return {"group": {"default": {"targets": list(IMAGES)}}, "target": targets}


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--push", action="store_true")
    mode.add_argument("--verify", action="store_true")
    options = parser.parse_args()
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if options.verify:
        expected = json.loads(os.environ["PUBLISHED_IMAGES"])
        for name in IMAGES:
            if resolve(name, sha) != expected[name]:
                raise ValueError(f"Unexpected digest for {tag(name, sha)}")
            print(f"Verified {name}: {expected[name]}")
        return
    plan = build_plan(os.environ["STAND_HOST"], sha)
    if not options.push:
        print(json.dumps(plan, indent=2))
        return
    if (os.environ.get("GITHUB_EVENT_NAME"), os.environ.get("GITHUB_REF"),
            os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_SHA")) != (
            "push", "refs/heads/main", REPO, sha):
        raise SystemExit("Publishing is restricted to the checked-out main revision")
    with tempfile.TemporaryDirectory() as tmp:
        bake = Path(tmp) / "stand.json"
        metadata = Path(tmp) / "metadata.json"
        bake.write_text(json.dumps(plan))
        subprocess.run(["docker", "buildx", "bake", "-f", bake, "--push",
                        "--metadata-file", metadata], check=True)
        built = json.loads(metadata.read_text())
        refs = {name: PACKAGE + "@" + built[name]["containerimage.digest"] for name in IMAGES}
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print("images=" + json.dumps(refs), file=out)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            for name in IMAGES:
                digest = built[name]["containerimage.digest"]
                print(f"- `{tag(name, sha)}` → `{digest}`", file=out)


if __name__ == "__main__":
    main()
