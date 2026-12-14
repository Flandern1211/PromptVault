# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Verify the documented Compose settings without starting containers."""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COMPOSE_MANAGED = {
    "DATABASE_URL": "postgresql://promptvault:{password}@db:5432/promptvault",
    "REDIS_URL": "redis://redis:6379/0",
    "PROMPTVAULT_DATA_DIR": "/app/data",
    "JWT_PRIVATE_KEY_PATH": "/app/secrets/jwt/private_key.pem",
    "JWT_PUBLIC_KEY_PATH": "/app/secrets/jwt/public_key.pem",
}
HOST_ONLY = {"BACKEND_PORT", "FRONTEND_PORT"}
BUILD_ARGS = {"DOCS_APP_URL": "docs", "VITE_DOCS_PORTAL_URL": "web"}


class ComposeEnvironmentTest(unittest.TestCase):
    def test_selected_production_file(self) -> None:
        # Include commented assignments, which document optional settings.
        keys = re.findall(r"^(?:# )?([A-Z][A-Z_0-9]+)=", (ROOT / ".env.example").read_text(), re.M)
        values = {key: f"fixture-{key.lower().replace('_', '-')}" for key in keys}
        runtime_keys = (
            values.keys() - COMPOSE_MANAGED.keys() - HOST_ONLY - BUILD_ARGS.keys()
            - {"POSTGRES_PASSWORD"}
        )

        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory)
            shutil.copyfile(ROOT / "docker-compose.yml", project / "docker-compose.yml")
            (project / ".env").write_text("ENVIRONMENT=development\nDB_ECHO=true\n")
            (project / ".env.production").write_text(
                "".join(f"{key}={value}\n" for key, value in values.items())
            )
            services = self.render(project)
            (project / ".env.production").write_text("")
            defaults = self.render(project)["web"]["environment"]

        self.assertEqual(defaults["ENVIRONMENT"], "production")
        self.assertIsNone(defaults.get("DB_ECHO"))
        self.assertIsNone(defaults.get("TOTP_ENCRYPTION_KEY"))
        web_env = services["web"]["environment"]
        self.assertEqual(
            {key: web_env.get(key) for key in sorted(runtime_keys)},
            {key: values[key] for key in sorted(runtime_keys)},
        )
        expected_managed = {
            key: value.format(password=values["POSTGRES_PASSWORD"])
            for key, value in COMPOSE_MANAGED.items()
        }
        self.assertEqual({key: web_env.get(key) for key in COMPOSE_MANAGED}, expected_managed)
        self.assertTrue(HOST_ONLY.isdisjoint(web_env))
        self.assertEqual(
            services["db"]["environment"]["POSTGRES_PASSWORD"], values["POSTGRES_PASSWORD"]
        )
        for key, service in BUILD_ARGS.items():
            self.assertEqual(services[service]["build"]["args"][key], values[key])

    @staticmethod
    def render(project: Path) -> dict:
        result = subprocess.run(
            ["docker", "compose", "--env-file", ".env.production", "config", "--format", "json"],
            cwd=project,
            env={"PATH": os.environ["PATH"]},
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(result.stdout)["services"]


if __name__ == "__main__":
    unittest.main()
