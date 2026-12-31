# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Rules for skill version snapshots (semantic version, messages, fields)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from src.services.skills.frontmatter import parse_skill_md
from src.services.skills.versioning import (
    ANONYMOUS_AUTHOR,
    MAX_MESSAGE_LENGTH,
    MessageTooLongError,
    author_name,
    build_message,
    normalize_message,
    parse_semantic_version,
    resolve_semantic_version,
    snapshot_fields,
)


@dataclass(frozen=True)
class _File:
    path: str
    size: int


class TestSemanticVersion:
    @pytest.mark.parametrize(
        "value", ["0.0.0", "1.2.3", " 2.0.0 ", "10.20.30", "999.999.999"]
    )
    def test_valid_versions_are_kept(self, value):
        assert parse_semantic_version(value) == value.strip()

    @pytest.mark.parametrize(
        "value",
        [
            None,
            123,
            1.0,
            ["1.0.0"],
            "",
            "1.0",
            "1.0.0.0",
            "v1.0.0",
            "1.0.0-beta",
            "a.b.c",
            "-1.0.0",
            "1" * 25 + ".0.0",
        ],
    )
    def test_invalid_versions_are_rejected(self, value):
        assert parse_semantic_version(value) is None

    def test_metadata_version_wins_when_valid(self):
        assert resolve_semantic_version("2.0.0", "1.0.0") == "2.0.0"

    def test_previous_value_carries_forward_when_metadata_absent_or_invalid(self):
        assert resolve_semantic_version(None, "1.0.0") == "1.0.0"
        assert resolve_semantic_version("nope", "1.0.0") == "1.0.0"

    def test_none_stays_none_so_no_version_is_invented(self):
        assert resolve_semantic_version(None, None) is None
        assert resolve_semantic_version("nope", None) is None


class TestFrontmatterMetadataVersion:
    def _parse(self, front: str) -> object:
        raw = f"---\n{front}---\nbody\n".encode()
        return parse_skill_md(raw, None, "skill.zip")

    def test_reads_metadata_version(self):
        meta = self._parse(
            "name: pdf-tools\ndescription: d\nmetadata:\n  version: 1.4.0\n"
        )
        assert meta.metadata_version == "1.4.0"

    def test_missing_metadata_or_version_is_none(self):
        assert self._parse("name: pdf-tools\ndescription: d\n").metadata_version is None
        meta = self._parse(
            "name: pdf-tools\ndescription: d\nmetadata:\n  author: someone\n"
        )
        assert meta.metadata_version is None

    def test_non_mapping_metadata_is_ignored(self):
        meta = self._parse(
            "name: pdf-tools\ndescription: d\nmetadata:\n  - version: 1.0.0\n"
        )
        assert meta.metadata_version is None

    def test_malformed_frontmatter_yields_no_metadata_version(self):
        meta = parse_skill_md(b"---\n: : bad: yaml\n---\nbody", None, "s.zip")
        assert meta.metadata_version is None


class TestMessagesAndAuthor:
    def test_default_messages_per_action(self):
        assert build_message("import") == "Import"
        assert build_message("replace") == "Replace files"
        assert build_message("restore", version_number=2) == "Restore version 2"

    def test_custom_message_is_trimmed_and_dropped_when_blank(self):
        assert build_message("import", "  custom  ") == "custom"
        assert build_message("import", "   ") == "Import"

    def test_messages_are_never_truncated_silently(self):
        # AC-09 raised the limit to 2000 characters; a message that fits is
        # stored as it is, and one that does not is refused (see
        # TestNormalizeMessage) rather than cut.
        assert build_message("import", "x" * 600) == "x" * 600
        assert len(build_message("import", "x" * 600)) == 600

    def test_author_name_falls_back_to_anonymous(self):
        assert author_name(SimpleNamespace(username="alice")) == "alice"
        assert author_name(None) == ANONYMOUS_AUTHOR
        assert author_name(SimpleNamespace(username=None)) == ANONYMOUS_AUTHOR


class TestNormalizeMessage:  # AC-09
    """The shared cleaning rules for user-supplied change descriptions."""

    def test_none_stays_none(self):
        assert normalize_message(None) is None

    def test_blank_and_whitespace_only_become_none(self):
        assert normalize_message("") is None
        assert normalize_message("   ") is None
        assert normalize_message("\n\n") is None

    def test_surrounding_whitespace_is_stripped(self):
        assert normalize_message("  hello  ") == "hello"

    def test_crlf_and_cr_become_lf(self):
        assert normalize_message("a\r\nb\rc\nd") == "a\nb\nc\nd"

    def test_internal_newlines_are_kept(self):
        assert normalize_message("first\n\nsecond") == "first\n\nsecond"

    def test_text_of_exactly_the_limit_is_kept(self):
        assert normalize_message("x" * MAX_MESSAGE_LENGTH) == "x" * MAX_MESSAGE_LENGTH

    def test_text_over_the_limit_is_refused_and_never_truncated(self):
        with pytest.raises(MessageTooLongError) as excinfo:
            normalize_message("x" * (MAX_MESSAGE_LENGTH + 1))
        assert str(excinfo.value) == f"message exceeds {MAX_MESSAGE_LENGTH} characters"

    def test_limit_counts_characters_after_cleaning(self):
        # Surrounding whitespace is stripped first, so this fits.
        assert normalize_message("  " + "x" * MAX_MESSAGE_LENGTH + "  ") == (
            "x" * MAX_MESSAGE_LENGTH
        )

    def test_build_message_uses_the_cleaned_value(self):
        assert build_message("import", "  a\r\nb  ") == "a\nb"

    def test_build_message_refuses_an_over_long_custom_message(self):
        with pytest.raises(MessageTooLongError):
            build_message("import", "x" * (MAX_MESSAGE_LENGTH + 1))


class TestSnapshotFields:
    def test_fields_come_from_prompt_package_and_files(self):
        now = datetime(2026, 12, 17, tzinfo=UTC)
        prompt = SimpleNamespace(
            title="My skill",
            category_id=7,
            note="a note",
            tags=[SimpleNamespace(name="x"), SimpleNamespace(name="y")],
            favorite=True,
            prompt="SKILL.md text",
        )
        package = SimpleNamespace(
            description="desc",
            skill_identifier="my-skill",
            format_warnings=["no_wrapping_folder"],
            source_archive_name="s.zip",
            files_updated_at=now,
        )
        files = [_File("SKILL.md", 5), _File("b.bin", 10)]
        fields = snapshot_fields(
            prompt,
            package,
            files=files,
            semantic_version="1.0.0",
            author="alice",
            message="Import",
            created_at=now,
        )
        assert fields["title"] == "My skill"
        assert fields["description"] == "desc"
        assert fields["skill_identifier"] == "my-skill"
        assert fields["category_id"] == 7
        assert fields["note"] == "a note"
        assert fields["tags"] == ["x", "y"]
        assert fields["favorite"] is True
        assert fields["file_count"] == 2
        assert fields["total_bytes"] == 15
        assert fields["format_warnings"] == ["no_wrapping_folder"]
        assert fields["source_archive_name"] == "s.zip"
        assert fields["files_updated_at"] == now
        assert fields["prompt_text"] == "SKILL.md text"
        assert fields["semantic_version"] == "1.0.0"
        assert fields["author"] == "alice"
        assert fields["message"] == "Import"
        assert fields["created_at"] == now

    def test_missing_package_uses_defaults(self):
        now = datetime(2026, 12, 17, tzinfo=UTC)
        prompt = SimpleNamespace(
            title="t",
            category_id=None,
            note=None,
            tags=None,
            favorite=False,
            prompt=None,
        )
        fields = snapshot_fields(
            prompt,
            None,
            files=[],
            semantic_version=None,
            author="anonymous",
            message="Import",
            created_at=now,
        )
        assert fields["description"] is None
        assert fields["skill_identifier"] == "skill"
        assert fields["tags"] == []
        assert fields["format_warnings"] == []
        assert fields["source_archive_name"] == "skill.zip"
        assert fields["files_updated_at"] == now
        assert fields["prompt_text"] == ""
        assert fields["file_count"] == 0
        assert fields["total_bytes"] == 0
