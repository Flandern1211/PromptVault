# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""``make dev`` stops both servers, and their children, on Ctrl-C (#239).

The real ``dev`` recipe runs here with stand-in servers: a fake Python that
sleeps for the backend, and a ``package.json`` whose ``dev`` script starts a
long-lived ``node`` process (so ``npm`` has a grandchild, like Vite does).
The recipe starts in its own session so the signal reaches the whole group, as
a terminal's Ctrl-C does, and nothing outside the test is touched.
"""

import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]

pytestmark = pytest.mark.skipif(
    sys.platform == "win32"
    or not all(shutil.which(t) for t in ("make", "npm", "node")),
    reason="needs make, npm and node on a POSIX system",
)

PACKAGE_JSON = """{
  "name": "dev-stub", "version": "0.0.0",
  "scripts": {
    "build": "node -e \\"0\\"",
    "dev": "node -e \\"console.log('dev-stub-ready');setInterval(() => {}, 1000)\\""
  }
}
"""


def _group_members(pgid: int) -> list[str]:
    out = subprocess.run(
        ["ps", "-axo", "pid=,pgid=,command="],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return [
        line.strip() for line in out.splitlines() if line.split()[1:2] == [str(pgid)]
    ]


@pytest.fixture
def sandbox(tmp_path: Path) -> Path:
    shutil.copy(REPO / "Makefile", tmp_path / "Makefile")
    (tmp_path / "package.json").write_text(PACKAGE_JSON)
    (tmp_path / "node_modules").mkdir()
    fake_python = tmp_path / ".venv" / "bin" / "python"
    fake_python.parent.mkdir(parents=True)
    fake_python.write_text("#!/bin/sh\nexec sleep 300\n")
    fake_python.chmod(0o755)
    (tmp_path / "run_web.py").write_text("")
    return tmp_path


@pytest.mark.parametrize("sig", [signal.SIGINT, signal.SIGTERM], ids=["ctrl-c", "term"])
def test_stopping_make_dev_leaves_no_process_behind(sandbox: Path, sig: int):
    proc = subprocess.Popen(
        ["make", "dev", "BACKEND_PORT=18870", "FRONTEND_PORT=18873"],
        cwd=sandbox,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )
    pgid = proc.pid
    try:
        deadline = time.monotonic() + 60
        ready = False
        while time.monotonic() < deadline and not ready:
            line = proc.stdout.readline()
            ready = "dev-stub-ready" in line
            assert (
                line or proc.poll() is None
            ), "make dev exited before the servers started"
        assert ready, "the stand-in servers never started"
        assert any("sleep 300" in m for m in _group_members(pgid))
        assert any("setInterval" in m for m in _group_members(pgid))

        os.killpg(pgid, sig)
        proc.wait(timeout=30)

        deadline = time.monotonic() + 10
        while _group_members(pgid) and time.monotonic() < deadline:
            time.sleep(0.2)
        assert _group_members(pgid) == []
    finally:
        if proc.poll() is None or _group_members(pgid):
            try:
                os.killpg(pgid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        proc.stdout.close()


def test_check_runtime_names_the_node_version_the_project_requires(tmp_path: Path):
    """The missing-Node message quotes the ``engines`` floor from package.json."""
    import json
    import re

    engines = json.loads((REPO / "package.json").read_text())["engines"]["node"]
    major = re.search(r"\d+", engines).group(0)

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "python3").symlink_to(sys.executable)
    env = {**os.environ, "PATH": f"{bin_dir}:/usr/bin:/bin"}
    if subprocess.run(["sh", "-c", "command -v node"], env=env).returncode == 0:
        pytest.skip("node is on the minimal PATH, so the error branch cannot run")

    result = subprocess.run(
        [shutil.which("make"), "-C", str(REPO), "check-runtime"],
        env=env,
        capture_output=True,
        text=True,
    )

    assert result.returncode != 0
    assert f"Node.js {major}+" in result.stdout
