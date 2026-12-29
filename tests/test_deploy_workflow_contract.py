# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Regression tests for the deployment workflow's transfer option contract."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import check_deploy_workflow


class DeployWorkflowContractTest(unittest.TestCase):
    def test_current_workflow_passes_transfer_contract(self) -> None:
        check_deploy_workflow.main()

    def test_rejects_ssh_port_option_for_scp(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace(
            'scp "${scp_options[@]}"', 'scp "${ssh_options[@]}"'
        )
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(AssertionError, "scp must not reuse"):
                    check_deploy_workflow.main()

    def test_current_workflow_enforces_backup_and_rollback_safety(self) -> None:
        check_deploy_workflow.main()

    def test_rejects_redundant_full_verify_job(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace(
            "jobs:\n  deploy:",
            "jobs:\n  verify:\n    uses: ./.github/workflows/ci.yml\n\n  deploy:",
        )
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(AssertionError, "must not rerun"):
                    check_deploy_workflow.main()

    def test_rejects_removed_branch_guard(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace(
            "if: github.ref == 'refs/heads/deploy/production'\n    runs-on:",
            "runs-on:",
        )
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(
                    AssertionError, "retain the branch/ref guard"
                ):
                    check_deploy_workflow.main()

    def test_rejects_missing_mutated_guard(self) -> None:
        script_path = (
            Path(__file__).resolve().parents[1] / "scripts" / "deploy_production.sh"
        )
        script = script_path.read_text(encoding="utf-8")
        regressed = script.replace(
            'if [[ "$MUTATED" != "true" ]]; then', "if false; then"
        )
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy_production.sh"
            candidate.write_text(regressed, encoding="utf-8")
            with self.assertRaises(AssertionError):
                with patch.object(check_deploy_workflow, "DEPLOY_SCRIPT", candidate):
                    check_deploy_workflow.main()

    def test_rejects_unsafe_backup_tar_exclude(self) -> None:
        script_path = (
            Path(__file__).resolve().parents[1] / "scripts" / "deploy_production.sh"
        )
        script = script_path.read_text(encoding="utf-8")
        anchored = "tar --anchored --exclude='data/backups'"
        self.assertIn(anchored, script)
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy_production.sh"
            for unsafe in (
                "tar --exclude='data/backups'",
                "tar --exclude='./data/backups/pre-deploy-*'",
            ):
                with self.subTest(unsafe=unsafe):
                    candidate.write_text(
                        script.replace(anchored, unsafe), encoding="utf-8"
                    )
                    with patch.object(
                        check_deploy_workflow, "DEPLOY_SCRIPT", candidate
                    ):
                        with self.assertRaises(AssertionError):
                            check_deploy_workflow.main()

    def test_rejects_hardcoded_compose_host_port(self) -> None:
        compose = check_deploy_workflow.COMPOSE.read_text(encoding="utf-8")
        regressed = compose.replace(
            check_deploy_workflow.EXPECTED_HOST_PORT_BINDING, "'8001:8001'"
        )
        self.assertNotEqual(compose, regressed)
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "docker-compose.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "COMPOSE", candidate):
                with self.assertRaisesRegex(AssertionError, "PROMPTVAULT_HOST_PORT"):
                    check_deploy_workflow.main()

    def test_rejects_missing_remote_host_port_export(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace(
            check_deploy_workflow.EXPECTED_REMOTE_HOST_PORT + " ", ""
        )
        self.assertNotEqual(workflow, regressed)
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(AssertionError, "PROMPTVAULT_HOST_PORT"):
                    check_deploy_workflow.main()

    def test_rejects_wrong_production_host_port(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace(
            check_deploy_workflow.EXPECTED_WORKFLOW_HOST_PORT,
            "PROMPTVAULT_HOST_PORT: '8001'",
        )
        self.assertNotEqual(workflow, regressed)
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(AssertionError, "public host port"):
                    check_deploy_workflow.main()

    def test_rejects_short_deploy_timeout(self) -> None:
        workflow = check_deploy_workflow.WORKFLOW.read_text(encoding="utf-8")
        regressed = workflow.replace("timeout-minutes: 60", "timeout-minutes: 30")
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy-production.yml"
            candidate.write_text(regressed, encoding="utf-8")
            with patch.object(check_deploy_workflow, "WORKFLOW", candidate):
                with self.assertRaisesRegex(AssertionError, "timeout"):
                    check_deploy_workflow.main()

    def test_rejects_unbounded_image_pull(self) -> None:
        script_path = (
            Path(__file__).resolve().parents[1] / "scripts" / "deploy_production.sh"
        )
        script = script_path.read_text(encoding="utf-8")
        regressed = script.replace("timeout --signal=TERM --kill-after=10", "")
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "deploy_production.sh"
            candidate.write_text(regressed, encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "bounded timeout"):
                with patch.object(check_deploy_workflow, "DEPLOY_SCRIPT", candidate):
                    check_deploy_workflow.main()


if __name__ == "__main__":
    unittest.main()
