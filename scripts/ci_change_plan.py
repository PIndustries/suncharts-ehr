#!/usr/bin/env python3
"""Build the bounded CI plan for a pull request or development push."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SAFE_TEST = re.compile(r"^[a-z0-9_]+$")
SAFE_PATH = re.compile(r"^[A-Za-z0-9_./-]+$")

SECURITY_RUST_TESTS = {
    "connect_onboarding",
    "connect_services_workflow",
    "connect_support_attachments",
    "partner_support_sso",
    "patient_portal",
}
SECURITY_SOURCES = {
    "src/auth.rs",
    "src/browser.rs",
    "src/connect_identity.rs",
    "src/connect_services.rs",
    "src/managed_connect.rs",
    "src/oauth.rs",
    "src/partner_support.rs",
    "src/patient_portal.rs",
}
GLOBAL_UI_FILES = {
    "package.json",
    "package-lock.json",
    "web/app.js",
    "web/display-format.js",
    "web/index.html",
    "web/shell.js",
    "web/style.css",
}
# The wording baseline guards every web/*.js screen, so any browser-script or
# baseline change has to re-run it.
STAFF_WORDING_TEST = "test_staff_wording.cjs"
STAFF_WORDING_BASELINE = "scripts/staff_wording_baseline.json"
# Some browser-script text is read by a program (the Sun assistant, generated
# bundle consumers), not by staff, so its exact bytes are pinned. Any change to
# a pinned file or the pin file itself has to re-run the guard.
PROGRAM_TEXT_PINS = "scripts/program_text_pins.json"
PROGRAM_TEXT_PINS_TEST = "test_program_text_pins.cjs"
# The release gate that decides whether a regression may be reused for a tag.
# A change here can silence the release regression, so it is planned alongside
# the workflow gates rather than only through its own unit test.
RELEASE_GATE_SOURCES = {"scripts/ci_prior_regression.py"}
UI_ALIASES = {
    "web/appointment-workflows.js": {"test_appointment_workflows_ui.cjs"},
    "web/clinical.js": {
        "test_diagnosis_links_ui.cjs",
        "test_patient_identity_ui.cjs",
        "test_rooming_ui.cjs",
        "test_visit_diagnoses_ui.cjs",
    },
    "web/connect-onboarding.js": {"test_connected_identity_ui.cjs"},
    "web/schedule-board.css": {"test_schedule_board_ui.cjs"},
    "web/schedule-board.js": {
        "test_previsit_workflow_binding_ui.cjs",
        "test_schedule_board_ui.cjs",
        "test_schedule_calendar.cjs",
        "test_week_calendar.cjs",
    },
    "web/scheduling.js": {
        "test_appointment_workflows_ui.cjs",
        "test_chart_scheduling.cjs",
        "test_previsit_workflow_binding_ui.cjs",
        "test_schedule_board_ui.cjs",
        "test_schedule_calendar.cjs",
        "test_week_calendar.cjs",
    },
}
# Files whose text is read by a program, not staff; the pin file itself is
# covered too, so editing or deleting an entry re-runs the guard.
PROGRAM_TEXT_PINNED_FILES = {
    "web/sun.js",
    "web/sun-workflow.js",
    "web/workflow-editor.js",
}


def _all_ui_tests() -> set[str]:
    return {path.name for path in (ROOT / "scripts").glob("test_*.cjs")}


def _direct_rust_test(source: str) -> str | None:
    if not source.startswith("src/") or not source.endswith(".rs"):
        return None
    candidate = Path(source).stem
    return candidate if (ROOT / "tests" / f"{candidate}.rs").is_file() else None


def _direct_ui_tests(path: str) -> set[str]:
    if path in UI_ALIASES:
        return set(UI_ALIASES[path])
    if not path.startswith("web/") or Path(path).suffix not in {".css", ".html", ".js"}:
        return set()
    stem = Path(path).stem.replace("-", "_")
    return {
        candidate.name
        for candidate in (ROOT / "scripts").glob(f"test_{stem}*.cjs")
    }


def build_plan(changed_files: list[str]) -> dict[str, object]:
    files = []
    for raw_path in changed_files:
        path = raw_path.strip()
        if not path:
            continue
        if path.startswith("./"):
            path = path[2:]
        files.append(path)
    files = sorted(set(files))
    rust_changed = False
    migration_smoke = False
    rust_tests: set[str] = set()
    python_tests: set[str] = {"scripts.test_ci_change_plan"}
    ui_tests: set[str] = set()
    javascript_files: set[str] = set()
    openapi_files: set[str] = set()
    deploy_contract = False

    for path in files:
        if path == "BUILD_VERSION":
            rust_changed = True
        if (
            path in {"Cargo.toml", "Cargo.lock", "build.rs"}
            or path.startswith("src/") and path.endswith(".rs")
            or path.startswith("tests/") and path.endswith(".rs")
            or path.startswith("migrations/") and path.endswith(".sql")
        ):
            rust_changed = True
            migration_smoke = True

        if path.startswith("tests/") and path.endswith(".rs"):
            # Modules in tests/<target>/ belong to tests/<target>.rs.
            candidate = Path(Path(path).parts[1]).stem
            if candidate != "migration_smoke" and (ROOT / "tests" / f"{candidate}.rs").is_file():
                rust_tests.add(candidate)
        direct_rust = _direct_rust_test(path)
        if direct_rust:
            rust_tests.add(direct_rust)
        if path in SECURITY_SOURCES:
            rust_tests.update(SECURITY_RUST_TESTS)

        if path in GLOBAL_UI_FILES:
            ui_tests.update(_all_ui_tests())
        else:
            ui_tests.update(_direct_ui_tests(path))
        if path.startswith("scripts/test_") and path.endswith(".cjs"):
            ui_tests.add(Path(path).name)
        if path.startswith("web/") and path.endswith(".js"):
            javascript_files.add(path)
            ui_tests.add(STAFF_WORDING_TEST)
        if path == STAFF_WORDING_BASELINE:
            ui_tests.add(STAFF_WORDING_TEST)
        if path in PROGRAM_TEXT_PINNED_FILES or path == PROGRAM_TEXT_PINS:
            ui_tests.add(PROGRAM_TEXT_PINS_TEST)

        if path.startswith("scripts/") and path.endswith(".py"):
            name = Path(path).name
            if name.startswith("test_"):
                python_tests.add(f"scripts.{Path(path).stem}")
            else:
                candidate = ROOT / "scripts" / f"test_{name}"
                if candidate.is_file():
                    python_tests.add(f"scripts.test_{Path(path).stem}")

        if path.startswith("deploy/") or path == "Dockerfile":
            deploy_contract = True
            python_tests.add("scripts.test_deploy_artifacts")
        if path in {
            ".github/workflows/publish-image.yml",
            ".github/workflows/publish-dev-preview.yml",
            "scripts/build_release_manifest.py",
        }:
            deploy_contract = True
            python_tests.add("scripts.test_deploy_artifacts")
        if path.startswith(".github/workflows/"):
            python_tests.add("scripts.test_ci_change_plan")
            python_tests.add("scripts.test_ci_rust_shards")
            python_tests.add("scripts.test_release_workflow")
            # A workflow edit can change how the reuse helper is invoked, and a
            # helper edit can change what the release gates do, so the two are
            # always checked together.
            python_tests.add("scripts.test_ci_prior_regression")
        if path in RELEASE_GATE_SOURCES:
            # Same reasoning as a workflow edit: the release gates have to be
            # re-checked, not just the helper's own unit test.
            python_tests.add("scripts.test_release_workflow")
            python_tests.add("scripts.test_ci_prior_regression")
        if path.startswith("tests/") and path.endswith(".rs"):
            # Adding, renaming or removing a test binary changes the release
            # shard plan; catch a broken plan here, not on the release tag.
            python_tests.add("scripts.test_ci_rust_shards")
        if path.startswith("api/") and path.endswith(".json"):
            openapi_files.add(path)

    for test in rust_tests:
        if not SAFE_TEST.fullmatch(test):
            raise ValueError(f"unsafe Rust test target: {test}")
    for path in (*ui_tests, *javascript_files, *openapi_files):
        if not SAFE_PATH.fullmatch(path):
            raise ValueError(f"unsafe CI path: {path}")

    return {
        "changed_files": files,
        "rust_changed": rust_changed,
        "migration_smoke": migration_smoke,
        "rust_tests": sorted(rust_tests),
        "python_tests": sorted(python_tests),
        "ui_tests": [f"scripts/{name}" for name in sorted(ui_tests)],
        "javascript_files": sorted(javascript_files),
        "openapi_files": sorted(openapi_files),
        "deploy_contract": deploy_contract,
    }


def changed_between(base: str, head: str) -> list[str]:
    result = subprocess.run(
        ["git", "diff", "--name-only", "--diff-filter=ACMRD", base, head],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.splitlines()


def write_github_outputs(plan: dict[str, object], destination: Path) -> None:
    values = {
        "rust_changed": str(plan["rust_changed"]).lower(),
        "migration_smoke": str(plan["migration_smoke"]).lower(),
        "rust_tests": " ".join(plan["rust_tests"]),
        "python_tests": " ".join(plan["python_tests"]),
        "ui_tests": " ".join(plan["ui_tests"]),
        "javascript_files": " ".join(plan["javascript_files"]),
        "openapi_files": " ".join(plan["openapi_files"]),
        "deploy_contract": str(plan["deploy_contract"]).lower(),
        "plan": json.dumps(plan, separators=(",", ":")),
    }
    with destination.open("a", encoding="utf-8") as output:
        for key, value in values.items():
            output.write(f"{key}={value}\n")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", default="HEAD")
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    plan = build_plan(changed_between(args.base, args.head))
    print(json.dumps(plan, indent=2))
    output = args.github_output or (
        Path(os.environ["GITHUB_OUTPUT"]) if os.environ.get("GITHUB_OUTPUT") else None
    )
    if output:
        write_github_outputs(plan, output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
