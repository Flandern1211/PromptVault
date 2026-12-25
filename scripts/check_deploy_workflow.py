# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Static guard for the production deployment workflow contract."""

from pathlib import Path

WORKFLOW = (
    Path(__file__).resolve().parents[1]
    / ".github"
    / "workflows"
    / "deploy-production.yml"
)
DEPLOY_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "deploy_production.sh"
COMPOSE = Path(__file__).resolve().parents[1] / "docker-compose.yml"
EXPECTED_NORMALIZATION = 'echo "IMAGE_REPOSITORY=docker.io/${DOCKERHUB_USERNAME,,}/promptvault" >> "$GITHUB_ENV"'
EXPECTED_BUILD_TAG = "${{ env.IMAGE_REPOSITORY }}:${{ env.IMAGE_TAG }}"
EXPECTED_REMOTE_IMAGE = 'image="${IMAGE_REPOSITORY}:${IMAGE_TAG}"'
EXPECTED_HOST_PORT_BINDING = "'${PROMPTVAULT_HOST_PORT:-8001}:8001'"
EXPECTED_WORKFLOW_HOST_PORT = "PROMPTVAULT_HOST_PORT: '7872'"
EXPECTED_REMOTE_HOST_PORT = "PROMPTVAULT_HOST_PORT='$PROMPTVAULT_HOST_PORT'"


def main() -> None:
    workflow = WORKFLOW.read_text(encoding="utf-8")
    script = DEPLOY_SCRIPT.read_text(encoding="utf-8")
    compose = COMPOSE.read_text(encoding="utf-8")
    assert EXPECTED_NORMALIZATION in workflow, (
        "Production workflow must normalize the Docker Hub image path to lowercase before build"
    )
    assert "ghcr.io" not in workflow, (
        "Production images must pull from Docker Hub so server registry-mirrors apply"
    )
    assert (
        "secrets.DOCKERHUB_USERNAME" in workflow
        and "secrets.DOCKERHUB_TOKEN" in workflow
    ), "Docker Hub publish must use the DOCKERHUB_USERNAME/DOCKERHUB_TOKEN secrets"
    assert EXPECTED_BUILD_TAG in workflow, "Build tag must use normalized env values"
    assert EXPECTED_REMOTE_IMAGE in workflow, (
        "Remote image pull must use the normalized IMAGE_REPOSITORY"
    )
    normalized = "IMAGE_REPOSITORY=docker.io/${DOCKERHUB_USERNAME,,}/promptvault"
    assert workflow.count(normalized) == 1, (
        "Only the build-time normalization may lowercase the repo"
    )
    assert 'scp "${ssh_options[@]}"' not in workflow, (
        "scp must not reuse ssh_options: scp -p preserves timestamps instead of setting the port"
    )
    assert workflow.count('scp "${scp_options[@]}"') == 2, (
        "Both archive upload and log download must use dedicated scp options"
    )
    assert workflow.count('-P "$port"') == 2, (
        "Every scp invocation must set its port with uppercase -P"
    )
    assert "for attempt in 1 2 3; do" in workflow
    assert "  verify:" not in workflow, (
        "Production deploy must not rerun full verification"
    )
    assert "uses: ./.github/workflows/ci.yml" not in workflow, (
        "Production deploy must reuse CI results from the validated commit"
    )
    assert "github.ref == 'refs/heads/deploy/production'" in workflow, (
        "Production deploy must retain the branch/ref guard"
    )
    assert "environment: production" in workflow, (
        "Production deploy must keep the production environment approval"
    )
    assert "github.event.inputs.mode" in workflow, (
        "Production deploy must retain manual deploy/rollback mode handling"
    )
    assert "MUTATED" in script and 'if [[ "$MUTATED" != "true" ]]; then' in script
    assert EXPECTED_HOST_PORT_BINDING in compose, (
        "Compose must publish web through PROMPTVAULT_HOST_PORT (default 8001)"
    )
    assert "PUBLIC_HEALTH_URL: http://43.142.161.220:7872/api/health" in workflow
    assert EXPECTED_WORKFLOW_HOST_PORT in workflow, (
        "Production workflow must set the public host port (7872) for Compose"
    )
    assert workflow.count(EXPECTED_REMOTE_HOST_PORT) == 2, (
        "Both deploy and rollback SSH commands must export PROMPTVAULT_HOST_PORT"
    )
    assert "--exclude='./data/backups/pre-deploy-*'" in script
    assert "public_health_check" in script
    assert (
        "timeout-minutes: 60" in workflow
    ), "Deploy job timeout must cover retry budget"
    assert "PULL_ATTEMPTS: '3'" in workflow
    assert "PULL_ATTEMPT_TIMEOUT_SECONDS: '600'" in workflow
    assert "PULL_RETRY_DELAY_SECONDS: '5'" in workflow
    assert (
        "timeout --signal=TERM --kill-after=10" in script
    ), "Each image pull attempt must have a bounded timeout"
    assert "trap terminate_handler TERM INT HUP" in script
    assert (
        "if: always()\n        run: |" in workflow
    ), "Public health check must run even when deployment fails"


if __name__ == "__main__":
    main()
