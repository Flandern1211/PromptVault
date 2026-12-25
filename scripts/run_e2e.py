# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Run browser tests against a fresh, disposable local application."""

import os
import secrets
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
PYTHON = ROOT / ".venv/bin/python"
PORT = 18770
BASE_URL = f"http://127.0.0.1:{PORT}"


def _interrupt(_signum: int, _frame: object) -> None:
    raise KeyboardInterrupt


def main() -> int:
    signal.signal(signal.SIGTERM, _interrupt)
    # Binding first prevents accidentally testing an existing, possibly real server.
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", PORT))
        except OSError:
            print(f"ERROR: E2E port {PORT} is already in use.", file=sys.stderr)
            return 1
        probe.listen()
        return _run(probe)


def _run(probe: socket.socket) -> int:
    subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
    subprocess.run(["npx", "playwright", "install", "chromium"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix="promptvault-e2e-") as tmp:
        scratch = Path(tmp)
        for name in ("src", "dist", "alembic", "alembic.ini"):
            (scratch / name).symlink_to(ROOT / name)
        (scratch / "data").mkdir()
        (scratch / "scripts").mkdir()
        shutil.copy(ROOT / "scripts/generate_jwt_keys.py", scratch / "scripts")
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
                "DATABASE_URL": f"sqlite:///{scratch}/data/e2e.db",
                "PROMPTVAULT_DATA_DIR": str(scratch / "data"),
                "ENVIRONMENT": "production",
                "API_DOCS_ENABLED": "true",
                "AUTH_ENABLED": "true",
                "TOTP_ENCRYPTION_KEY": secrets.token_hex(32),
                # Outlive the 75-minute nightly job so saved browser states remain valid.
                "JWT_ACCESS_TOKEN_EXPIRE_SECONDS": "7200",
                "DISABLE_RATE_LIMITING": "true",
                "TEST_ADMIN_USERNAME": "e2e_admin",
                "TEST_ADMIN_PASSWORD": "E2e-Test-Password123!",
                "E2E_AUTH_STATE_PATH": str(scratch / "auth-state.json"),
                "E2E_DISPOSABLE": "1",
                "ACCESSIBILITY_AUTH_STATE_DIR": str(scratch / "accessibility-auth"),
                "ACCESSIBILITY_USER_USERNAME": "e2e_accessibility_user",
                "ACCESSIBILITY_USER_PASSWORD": "E2e-User-Password123!",
                "ACCESSIBILITY_EXTERNAL_SERVER": "1",
                "ACCESSIBILITY_BASE_URL": BASE_URL,
            }
        )
        # Exercise the enabled recovery view without connecting to a real relay.
        if os.environ.get("E2E_PASSWORD_RESET_EMAIL_ENABLED") == "1":
            env.update(
                {
                    "E2E_PASSWORD_RESET_EMAIL_ENABLED": "1",
                    "PASSWORD_RESET_EMAIL_ENABLED": "true",
                    "APP_BASE_URL": "https://promptvault.example.invalid",
                    "SMTP_HOST": "127.0.0.1",
                    "SMTP_PORT": "1",
                }
            )
        env["ACCESSIBILITY_ADMIN_USERNAME"] = env["TEST_ADMIN_USERNAME"]
        env["ACCESSIBILITY_ADMIN_PASSWORD"] = env["TEST_ADMIN_PASSWORD"]
        subprocess.run(
            [str(PYTHON), "scripts/generate_jwt_keys.py"],
            cwd=scratch,
            env=env,
            check=True,
        )
        subprocess.run(
            [str(PYTHON), "-m", "alembic", "upgrade", "head"],
            cwd=scratch,
            env=env,
            check=True,
        )
        subprocess.run(
            [str(PYTHON), str(ROOT / "scripts/seed_e2e.py")],
            cwd=scratch,
            env=env,
            check=True,
        )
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
            for _ in range(120):
                if server.poll() is not None:
                    raise RuntimeError("E2E server exited before becoming ready")
                try:
                    with urlopen(BASE_URL + "/auth/login", timeout=1):
                        break
                except URLError, TimeoutError:
                    time.sleep(0.5)
            else:
                raise RuntimeError("E2E server did not become ready")
            args = shlex.split(os.environ.get("E2E_ARGS", ""))
            if not any(
                arg == "--project" or arg.startswith("--project=") for arg in args
            ):
                args.insert(0, "--project=e2e")
            return subprocess.run(
                ["npx", "playwright", "test", *args], cwd=ROOT, env=env
            ).returncode
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    sys.exit(main())
