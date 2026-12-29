# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Exercise the production scripts only in a disposable installation."""

import os
import shutil
import subprocess
import tarfile
import time
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
SHA = "a" * 40
FILES = (
    ".env",
    "data/record",
    "data/gallery/data/backups/pic",
    "assets/image",
    "assets/gallery/data/backups/icon.svg",
    "secrets/jwt/private_key.pem",
    "secrets/jwt/public_key.pem",
)
OLD_DIRS = [f"pre-deploy-{year}0101T000000Z-old" for year in (2000, 2097, 2098, 2099)]
DAILY_BODY = "#!/usr/bin/env bash\n# daily backup from release\n"


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8", newline="\n")


def stub(root, name, commands):
    path = root / "bin" / name
    write(path, "#!/usr/bin/env bash\nset -eu\n" + commands)
    path.chmod(0o755)


@pytest.fixture
def install(tmp_path):
    root = tmp_path / "install"
    for name in (
        *FILES,
        "secrets/extra",
        "docker-compose.yml",
        "data/backups/other",
        "backups/unrelated",
        ".deploy/successful-image",
    ):
        write(root / name, name)
    for name in OLD_DIRS:
        write(root / "data/backups" / name / "previous", name)
    (root / "tmp").mkdir()
    script = root / "scripts/deploy_production.sh"
    write(script, (SCRIPTS / script.name).read_text(encoding="utf-8"))
    release = tmp_path / "release"
    for name, content in (
        ("docker-compose.yml", "new compose"),
        ("scripts/deploy_production.sh", script.read_text()),
        ("scripts/backup.sh", DAILY_BODY),
    ):
        write(release / name, content)
    (release / "scripts/backup.sh").chmod(0o755)
    with tarfile.open(root / "source.tar.gz", "w:gz") as archive:
        archive.add(release, arcname=".")
    stub(
        root,
        "docker",
        """
printf '%s\\n' "$*" >> "$TEST_ROOT/docker.log"
case " $* " in
    *" pg_dump "*) echo fixture-database; exit "$DUMP_STATUS" ;;
esac
""",
    )
    return root


@pytest.fixture
def bash():
    if os.name == "nt":
        git = shutil.which("git")
        if git:
            for prefix in Path(git).resolve().parents[1:3]:
                candidate = prefix / "bin/bash.exe"
                if candidate.is_file():
                    return str(candidate)
        pytest.skip("Git Bash is required for shell backup integration tests")
    executable = shutil.which("bash")
    if not executable:
        pytest.skip("bash is required for shell backup integration tests")
    return executable


def run(root, bash, *, daily=False, dump_status=0, disk_full=False):
    if disk_full:
        stub(
            root,
            "df",
            """
case " $* " in
    *--output=avail*) printf 'Avail\\n0\\n' ;;
    *) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/test 100 100 0 100%% /\\n' ;;
esac
""",
        )
    if daily:
        source = SCRIPTS / "backup.sh"
        assert source.is_file(), "scripts/backup.sh is missing from the release source"
        write(root / "scripts/backup.sh", source.read_text(encoding="utf-8"))
        command = 'cd .. && bash "$TEST_ROOT/scripts/backup.sh"'
    else:
        command = (
            f"bash scripts/deploy_production.sh deploy test-image {SHA} source.tar.gz"
        )
    return subprocess.run(
        [
            bash,
            "-c",
            'export TEST_ROOT="$PWD" TMPDIR="$PWD/tmp" '
            'PATH="$PWD/bin:/usr/bin:$PATH"; ' + command,
        ],
        cwd=root,
        env={**os.environ, "DUMP_STATUS": str(dump_status), "PUBLIC_HEALTH_URL": ""},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=45,
    )


def archive_names(path):
    with tarfile.open(path, "r:gz") as archive:
        return {name.removeprefix("./") for name in archive.getnames()}


def test_predeploy_archive(install, bash):
    result = run(install, bash)
    assert result.returncode == 0, result.stdout
    [archive] = (install / "data/backups").glob("pre-deploy-*/files.tar.gz")
    names = archive_names(archive)
    assert set(FILES) <= names
    assert not any(name.startswith(("data/backups/", "backups/")) for name in names)


def test_predeploy_failed_dump_preserves_backups(install, bash):
    backups = install / "data/backups"

    def snapshot():
        return {
            path.relative_to(backups): path.read_bytes() if path.is_file() else None
            for path in backups.rglob("*")
        }

    before = snapshot()
    result = run(install, bash, dump_status=23)
    assert result.returncode != 0, result.stdout
    assert "pg_dump" in (install / "docker.log").read_text().split()
    assert snapshot() == before


def test_predeploy_retention(install, bash):
    result = run(install, bash)
    assert result.returncode == 0, result.stdout
    backups = install / "data/backups"
    [created] = backups.glob(f"pre-deploy-*-{SHA}")
    assert {p.name for p in backups.iterdir()} == {
        created.name,
        *OLD_DIRS[-2:],
        "other",
    }
    assert (backups / "other").read_text() == "data/backups/other"
    assert (install / "data/record").read_text() == "data/record"


def test_deploy_installs_daily_script(install, bash):
    write(install / "scripts/backup.sh", "old script")
    result = run(install, bash)
    assert result.returncode == 0, result.stdout
    installed = install / "scripts/backup.sh"
    assert installed.read_text() == DAILY_BODY
    if os.name != "nt":
        assert os.access(installed, os.X_OK)


def test_predeploy_full_disk(install, bash):
    result = run(install, bash, disk_full=True)
    assert result.returncode != 0, result.stdout
    assert "ERROR" in result.stdout
    assert {p.name for p in (install / "data/backups").iterdir()} == {
        *OLD_DIRS,
        "other",
    }
    assert (install / "docker-compose.yml").read_text() == "docker-compose.yml"
    assert not (install / ".deploy/release.yml").exists()
    log = install / "docker.log"
    if log.exists():
        assert not any(
            word in log.read_text().split()
            for word in ("pg_dump", "pull", "up", "alembic")
        )


def seed_daily(root):
    backups = root / "backups"
    old = backups / "promptvault-20010101T000000Z.tar.gz"
    recent = backups / "promptvault-20010102T000000Z.tar.gz"
    write(old, "old")
    write(recent, "recent")
    timestamp = time.time() - 9 * 86400
    os.utime(old, (timestamp, timestamp))
    return old, recent


@pytest.mark.parametrize("overlay", [False, True])
def test_daily_archive(install, bash, overlay):
    old, recent = seed_daily(install)
    if overlay:
        write(install / ".deploy/release.yml", "overlay")
    result = run(install, bash, daily=True)
    assert result.returncode == 0, result.stdout
    assert not old.exists()
    assert recent.read_text() == "recent"
    [archive] = set(old.parent.glob("promptvault-*.tar.gz")) - {recent}
    names = archive_names(archive)
    assert {*FILES, "secrets/extra"} <= names
    assert not any(name.startswith(("data/backups/", "backups/")) for name in names)
    with tarfile.open(archive) as contents:
        assert any(
            member.isfile()
            and contents.extractfile(member).read() == b"fixture-database\n"
            for member in contents
        )
    assert not list((install / "tmp").iterdir())
    [call] = [
        line.split()
        for line in (install / "docker.log").read_text().splitlines()
        if "pg_dump" in line.split()
    ]
    assert call[0] == "compose"
    assert call[call.index("--env-file") + 1].removeprefix("./") == ".env"
    compose_files = [
        call[i + 1].removeprefix("./") for i, arg in enumerate(call) if arg == "-f"
    ]
    assert compose_files == ["docker-compose.yml"] + (
        [".deploy/release.yml"] if overlay else []
    )
    assert "exec" in call
    assert call[call.index("db") :] == [
        "db",
        "pg_dump",
        "-U",
        "promptvault",
        "-Fc",
        "promptvault",
    ]


@pytest.mark.parametrize("failure", ["dump", "tar", "space"])
def test_daily_failure_preserves_backups(install, bash, failure):
    old, recent = seed_daily(install)
    if failure == "tar":
        # Write real archive bytes before reporting a failure.
        stub(
            install,
            "tar",
            'tar_path=$(PATH=/usr/bin:/bin command -v tar)\n"$tar_path" "$@"\nexit 23\n',
        )
    result = run(
        install,
        bash,
        daily=True,
        dump_status=int(failure == "dump"),
        disk_full=failure == "space",
    )
    assert result.returncode != 0, result.stdout
    if failure == "space":
        assert "ERROR" in result.stdout
        log = install / "docker.log"
        assert not log.exists() or "pg_dump" not in log.read_text()
    assert old.read_text() == "old" and recent.read_text() == "recent"
    assert set(old.parent.iterdir()) == {old, recent, old.parent / "unrelated"}
    assert not list((install / "tmp").iterdir())
