# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""API shape and import rules the spec-vs-code audit could not confirm (#239).

Already covered elsewhere, so not repeated here:

- An invalid import ``mode`` is a 422 with ``loc == ["mode"]`` (#250):
  ``tests/test_api_endpoints.py::TestImportEndpoints``.
- ``GET /api/tags`` returns ``{"tags": [{"name", "count"}]}`` and
  ``GET /api/categories`` returns ``{"categories": [name, ...]}``:
  ``tests/test_api_endpoints.py::TestCategoryAndTagEndpoints``.
- Unknown-visibility writes are 404, not 403 (#249):
  ``tests/integration/test_authorization_matrix.py``.
"""

import io
import json

import pytest
from fixtures.skills.api_helpers import SkillApi

from src.services.logging_service import logging_service
from src.web.validators.constraints import MAX_FILE_SIZE_BYTES

CSV = b"title,prompt,note,category,tags,favorite\nImported,Body,,Imported,tag1,No\n"


@pytest.fixture
def api(api_client_context) -> SkillApi:
    return SkillApi(client=api_client_context["client"])


@pytest.fixture
def editor(api: SkillApi) -> dict:
    return api.make_user("contract-editor-id", "contract_editor", role="editor")


def _create(api: SkillApi, headers: dict, **fields):
    data = {"title": "Contract prompt", "prompt": "Body", **fields}
    return api.client.post("/api/prompts", headers=headers, data=data)


def _titles(api: SkillApi, headers: dict) -> list[str]:
    prompts = api.client.get("/api/prompts", headers=headers).json()["prompts"]
    return sorted(p["title"] for p in prompts.values())


def _import(api: SkillApi, headers: dict, name: str, body: bytes, ctype: str):
    return api.client.post(
        "/api/import",
        headers=headers,
        data={"mode": "append"},
        files={"file": (name, io.BytesIO(body), ctype)},
    )


class TestValidationErrorShape:
    """SPEC_APP 6.3: a 422 carries ``error``, ``details`` and ``errors``."""

    def test_field_failure_has_the_documented_fields(self, api, editor):
        response = _create(api, editor, title="   ")

        assert response.status_code == 422
        body = response.json()
        assert body["error"] == "Validation failed"
        assert body["details"] and all(isinstance(d, str) for d in body["details"])
        for entry in body["errors"]:
            assert {"type", "loc", "msg"} <= set(entry)

    def test_request_validation_details_omit_the_body_prefix(self, api, editor):
        response = api.client.post(
            "/api/prompts", headers=editor, data={"title": "No body"}
        )

        assert response.status_code == 422
        body = response.json()
        assert any(d.startswith("prompt:") for d in body["details"])
        assert not any(d.startswith("body.") for d in body["details"])

    def test_the_422_keeps_the_request_id_header(self, api, editor):
        response = api.client.post(
            "/api/prompts",
            headers={**editor, "X-Request-ID": "audit-422"},
            data={"title": "x"},
        )

        assert response.status_code == 422
        assert response.headers["X-Request-ID"] == "audit-422"


class TestTagLimit:
    """A prompt carries at most 50 tags, each at most 50 characters."""

    def test_fifty_tags_are_accepted(self, api, editor):
        tags = ",".join(f"t{i}" for i in range(50))

        assert _create(api, editor, tags=tags).status_code == 201

    def test_fifty_one_tags_are_a_422_naming_the_limit(self, api, editor):
        tags = ",".join(f"t{i}" for i in range(51))

        response = _create(api, editor, tags=tags)

        assert response.status_code == 422
        assert response.json()["error"] == "Validation failed"
        assert "Maximum 50 tags" in " ".join(response.json()["details"])
        assert _titles(api, editor) == []

    def test_a_tag_over_fifty_characters_is_a_422(self, api, editor):
        response = _create(api, editor, tags="x" * 51)

        assert response.status_code == 422
        assert "50 characters" in " ".join(response.json()["details"])


class TestPromptFieldNames:
    """The API names the body ``prompt`` and exposes ``semantic_version`` everywhere."""

    def test_item_list_and_search_use_prompt_not_content(self, api, editor):
        created = _create(api, editor, semantic_version="1.2.3", tags="a")
        prompt_id = str(created.json()["prompt_id"])

        single = api.client.get(f"/api/prompts/{prompt_id}", headers=editor).json()
        listed = api.client.get("/api/prompts", headers=editor).json()["prompts"]
        searched = api.client.get("/api/prompts/search", headers=editor).json()[
            "prompts"
        ]

        for item in (single, listed[prompt_id], searched[prompt_id]):
            assert item["prompt"] == "Body"
            assert "content" not in item
            assert item["semantic_version"] == "1.2.3"

    def test_a_prompt_without_a_version_reports_none(self, api, editor):
        prompt_id = str(_create(api, editor).json()["prompt_id"])

        listed = api.client.get("/api/prompts", headers=editor).json()["prompts"]

        assert "semantic_version" in listed[prompt_id]
        assert listed[prompt_id]["semantic_version"] in (None, "")


class TestImportRejectsBadFiles:
    """AC-004: a bad format, type or size is refused and the data stays as it was."""

    @pytest.fixture(autouse=True)
    def _one_existing_prompt(self, api, editor):
        _create(api, editor, title="Existing")

    def test_a_disallowed_extension_is_a_400(self, api, editor):
        response = _import(api, editor, "payload.exe", b"x", "application/octet-stream")

        assert response.status_code == 400
        assert "Invalid file extension" in response.json()["error"]
        assert _titles(api, editor) == ["Existing"]

    def test_an_empty_file_is_a_400(self, api, editor):
        response = _import(api, editor, "empty.csv", b"", "text/csv")

        assert response.status_code == 400
        assert _titles(api, editor) == ["Existing"]

    def test_a_file_over_the_size_limit_is_a_400(self, api, editor):
        body = b"x" * (MAX_FILE_SIZE_BYTES + 1)

        response = _import(api, editor, "big.csv", body, "text/csv")

        assert response.status_code == 400
        assert "exceeds maximum" in response.json()["error"]
        assert _titles(api, editor) == ["Existing"]

    def test_a_valid_csv_still_imports(self, api, editor):
        response = _import(api, editor, "ok.csv", CSV, "text/csv")

        assert response.status_code == 200
        assert _titles(api, editor) == ["Existing", "Imported"]

    def test_a_disallowed_declared_mime_type_is_refused(self, api, editor):
        response = _import(api, editor, "ok.csv", CSV, "application/x-msdownload")

        assert response.status_code in (400, 422)
        assert _titles(api, editor) == ["Existing"]

    @pytest.mark.parametrize(
        "declared", ["application/octet-stream", "application/vnd.ms-excel", ""]
    )
    def test_a_generic_or_empty_declared_mime_type_falls_back_to_the_extension(
        self, api, editor, declared
    ):
        response = _import(api, editor, "ok.csv", CSV, declared)

        assert response.status_code == 200

    @pytest.mark.parametrize(
        "body",
        [
            b"not json",
            b"5",
            b'"text"',
            b"[1, 2]",
            b'{"prompts": 5}',
            b'{"prompts": {"1": 5}}',
            b"\xff\xfe\x00",
        ],
    )
    def test_malformed_json_is_a_400(self, api, editor, body):
        response = _import(api, editor, "bad.json", body, "application/json")

        assert response.status_code == 400
        error = response.json()["error"]
        assert "JSON, CSV or Markdown" in error
        assert "Expecting value" not in error
        assert _titles(api, editor) == ["Existing"]


class TestTagAndCategoryAudit:
    """SPEC_TAG_CATEGORY_MANAGEMENT SEC-003: tag and category writes are audited."""

    @pytest.mark.xfail(
        strict=True, reason="#280: the tag and category routers never audit-log"
    )
    @pytest.mark.parametrize(
        ("path", "needle"),
        [("/api/tags", "tag"), ("/api/categories", "categor")],
    )
    def test_creating_one_writes_an_audit_event(self, api, tmp_path, path, needle):
        log_dir = tmp_path / "logs"
        logging_service.configure_logging(
            log_dir=str(log_dir), environment="test", force=True
        )
        headers = api.make_user("audit-editor-id", "audit_editor", role="editor")

        response = api.client.post(path, headers=headers, json={"name": "audited"})

        assert response.status_code in (200, 201), response.text
        audit_file = log_dir / "audit.log"
        events = (
            [json.loads(line) for line in audit_file.read_text().splitlines() if line]
            if audit_file.exists()
            else []
        )
        assert [e for e in events if needle in e.get("action", "")]
