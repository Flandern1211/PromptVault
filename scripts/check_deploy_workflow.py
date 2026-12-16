# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Static guard for the production image repository's lowercase contract."""

from pathlib import Path

WORKFLOW = (
    Path(__file__).resolve().parents[1]
    / ".github"
    / "workflows"
    / "deploy-production.yml"
)
EXPECTED_NORMALIZATION = (
    'echo "IMAGE_REPOSITORY=ghcr.io/${GITHUB_REPOSITORY,,}" >> "$GITHUB_ENV"'
)
EXPECTED_BUILD_TAG = "${{ env.IMAGE_REPOSITORY }}:${{ env.IMAGE_TAG }}"
EXPECTED_REMOTE_IMAGE = 'image="${IMAGE_REPOSITORY}:${IMAGE_TAG}"'


def main() -> None:
    workflow = WORKFLOW.read_text(encoding="utf-8")
    assert (
        EXPECTED_NORMALIZATION in workflow
    ), "Production workflow must normalize IMAGE_REPOSITORY to lowercase before build"
    assert (
        "IMAGE_REPOSITORY: ghcr.io/${{ github.repository }}" not in workflow
    ), "Registry repository must not use the case-preserving github.repository value"
    assert EXPECTED_BUILD_TAG in workflow, "Build tag must use normalized env values"
    assert (
        EXPECTED_REMOTE_IMAGE in workflow
    ), "Remote image pull must use the normalized IMAGE_REPOSITORY"
    normalized = "IMAGE_REPOSITORY=ghcr.io/${GITHUB_REPOSITORY,,}"
    assert (
        workflow.count(normalized) == 1
    ), "Only the build-time normalization may lowercase the repo"
    assert (
        'scp "${ssh_options[@]}"' not in workflow
    ), "scp must not reuse ssh_options: scp -p preserves timestamps instead of setting the port"
    assert (
        workflow.count('scp "${scp_options[@]}"') == 2
    ), "Both archive upload and log download must use dedicated scp options"
    assert (
        workflow.count('-P "$port"') == 2
    ), "Every scp invocation must set its port with uppercase -P"


if __name__ == "__main__":
    main()
