# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Regenerate the README screenshots in docs/images/gallery.

Starts a fresh, disposable copy of the application (own SQLite database, own
data directory, own JWT keys, port 18771) the same way ``scripts/run_e2e.py``
does, fills it with synthetic demo content, and captures every screenshot
listed in ``scripts/capture_gallery.mjs``. Nothing touches ``data/``,
``data-dev/`` or the live Docker stack.

Screenshots are written to a temporary directory first and copied into the
gallery only when every capture succeeded, so a failed run never leaves the
gallery half replaced.

Usage:
    make gallery                      # or: python3 scripts/refresh_gallery.py
    python3 scripts/refresh_gallery.py --only main_page,trash
    python3 scripts/refresh_gallery.py --list
    python3 scripts/refresh_gallery.py --output /tmp/preview
"""

import argparse
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
PYTHON = ROOT / ".venv/bin/python"
CAPTURE_SCRIPT = ROOT / "scripts/capture_gallery.mjs"
DEFAULT_OUTPUT = ROOT / "docs/images/gallery"
PORT = 18771
BASE_URL = f"http://127.0.0.1:{PORT}"
ADMIN_USERNAME = "alice"
ADMIN_PASSWORD = "Gallery-Demo-Password123!"

SKILL_MD = """---
name: meeting-notes
description: Turn a raw meeting transcript into decisions, owners and next steps.
---
# Meeting notes

Read the transcript, then write:

1. **Decisions** made, one per line.
2. **Actions** with an owner and a due date.
3. **Open questions** nobody could answer.

Keep it under one page. See `references/template.md` for the layout.
"""
SKILL_TEMPLATE = "## Decisions\n\n## Actions\n\n## Open questions\n"


def _interrupt(_signum: int, _frame: object) -> None:
    raise KeyboardInterrupt


def _manifest_names() -> list[str]:
    """Return the screenshot names declared in the capture script."""
    source = CAPTURE_SCRIPT.read_text(encoding="utf-8")
    return re.findall(r"^\s+shot: '([a-z_]+)',$", source, flags=re.MULTILINE)


def _write_skill_archive(path: Path) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("meeting-notes/SKILL.md", SKILL_MD)
        archive.writestr("meeting-notes/references/template.md", SKILL_TEMPLATE)


def _wait_until_ready(server: subprocess.Popen[bytes]) -> None:
    for _ in range(120):
        if server.poll() is not None:
            raise RuntimeError("Gallery server exited before becoming ready")
        try:
            with urlopen(BASE_URL + "/auth/login", timeout=1):
                return
        except URLError, TimeoutError:
            time.sleep(0.5)
    raise RuntimeError("Gallery server did not become ready")


def _install(captured: Path, output: Path, names: list[str]) -> None:
    output.mkdir(parents=True, exist_ok=True)
    for source in sorted(captured.rglob("*.jpg")):
        target = output / source.relative_to(captured)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        print(
            f"  updated {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}"
        )
    if names:
        return  # A partial run says nothing about which files are unreferenced.
    known = {path.name for path in captured.rglob("*.jpg")}
    unmanaged = sorted(
        str(path.relative_to(output))
        for path in output.rglob("*.jpg")
        if path.name not in known
    )
    if unmanaged:
        print(
            "Images in the output folder that this run did not produce "
            "(unreferenced files can be deleted):"
        )
        for name in unmanaged:
            print(f"  {name}")


def _run(probe: socket.socket, args: argparse.Namespace) -> int:
    if not args.skip_build:
        subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
    subprocess.run(["npx", "playwright", "install", "chromium"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix="promptvault-gallery-") as tmp:
        scratch = Path(tmp)
        for name in ("src", "dist", "alembic", "alembic.ini"):
            (scratch / name).symlink_to(ROOT / name)
        (scratch / "data").mkdir()
        (scratch / "scripts").mkdir()
        shutil.copy(ROOT / "scripts/generate_jwt_keys.py", scratch / "scripts")
        captured = scratch / "captured"
        skill_zip = scratch / "meeting-notes.zip"
        _write_skill_archive(skill_zip)
        # Do not inherit application configuration or load the repository .env.
        env = {
            key: os.environ[key]
            for key in (
                "PATH",
                "HOME",
                "TMPDIR",
                "CI",
                "PLAYWRIGHT_BROWSERS_PATH",
                "SYSTEMROOT",
            )
            if key in os.environ
        }
        env.update(
            {
                "PYTHONPATH": str(ROOT),
                "DATABASE_URL": f"sqlite:///{scratch}/data/gallery.db",
                "PROMPTVAULT_DATA_DIR": str(scratch / "data"),
                "ENVIRONMENT": "production",
                "AUTH_ENABLED": "true",
                "TOTP_ENCRYPTION_KEY": secrets.token_hex(32),
                "DISABLE_RATE_LIMITING": "true",
                "GALLERY_ADMIN_USERNAME": ADMIN_USERNAME,
                "GALLERY_ADMIN_PASSWORD": ADMIN_PASSWORD,
                "GALLERY_BASE_URL": BASE_URL,
                "GALLERY_OUTPUT_DIR": str(captured),
                "GALLERY_SKILL_ZIP": str(skill_zip),
                "GALLERY_ONLY": ",".join(args.only),
            }
        )
        for command in (
            [str(PYTHON), "scripts/generate_jwt_keys.py"],
            [str(PYTHON), "-m", "alembic", "upgrade", "head"],
            [str(PYTHON), str(ROOT / "scripts/seed_gallery.py")],
        ):
            subprocess.run(command, cwd=scratch, env=env, check=True)
        server = subprocess.Popen(
            [
                str(PYTHON),
                "-c",
                f"import socket, uvicorn; sock = socket.socket(fileno={probe.fileno()}); "
                "uvicorn.Server(uvicorn.Config('src.web.app:app')).run(sockets=[sock])",
            ],
            cwd=scratch,
            env=env,
            pass_fds=(probe.fileno(),),
        )
        probe.close()
        try:
            _wait_until_ready(server)
            result = subprocess.run(
                ["node", str(CAPTURE_SCRIPT)], cwd=ROOT, env=env
            ).returncode
            if result != 0:
                print("Capture failed; the gallery was not changed.", file=sys.stderr)
                return result
            print(f"Installing screenshots into {args.output}")
            _install(captured, args.output, args.only)
            return 0
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--only",
        type=lambda value: [part for part in value.split(",") if part],
        default=[],
        help="comma-separated screenshot names to refresh (default: all)",
    )
    parser.add_argument("--list", action="store_true", help="list screenshot names")
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"destination folder (default: {DEFAULT_OUTPUT.relative_to(ROOT)})",
    )
    parser.add_argument(
        "--skip-build",
        action="store_true",
        help="reuse the existing dist/ instead of running npm run build",
    )
    args = parser.parse_args()
    names = _manifest_names()
    if args.list:
        print("\n".join(names))
        return 0
    unknown = sorted(set(args.only) - set(names))
    if unknown:
        print(f"ERROR: unknown screenshot(s): {', '.join(unknown)}", file=sys.stderr)
        print(f"Known: {', '.join(names)}", file=sys.stderr)
        return 2
    signal.signal(signal.SIGTERM, _interrupt)
    # Binding first prevents capturing an existing, possibly real server.
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", PORT))
        except OSError:
            print(f"ERROR: gallery port {PORT} is already in use.", file=sys.stderr)
            return 1
        probe.listen()
        return _run(probe, args)


if __name__ == "__main__":
    sys.exit(main())
