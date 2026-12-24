# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Full-text search correctness tests (ranking, sort precedence, pagination).

Requires SQLite FTS5. If the interpreter's SQLite build lacks FTS5, the
whole module is skipped with a clear message rather than failing.
"""

import sqlite3
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from src.db.models import Category, Prompt, User
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.prompt_repository import logger as _repo_logger


def _sqlite_has_fts5() -> bool:
    conn = sqlite3.connect(":memory:")
    try:
        options = {row[0] for row in conn.execute("PRAGMA compile_options")}
        return any(opt.startswith("ENABLE_FTS5") for opt in options)
    finally:
        conn.close()


pytestmark = pytest.mark.skipif(
    not _sqlite_has_fts5(),
    reason="SQLite build does not have FTS5 compiled in (PRAGMA compile_options lacks ENABLE_FTS5)",
)


def _make_user(session: Session) -> User:
    user_id = str(uuid.uuid4())
    user = User(
        id=user_id,
        username=f"user_{user_id[:8]}",
        display_name="FTS Test User",
        email=f"{user_id[:8]}@example.com",
        password_hash="hashed_password_placeholder",
        role="user",
    )
    session.add(user)
    session.flush()
    return user


def _make_category(session: Session, name: str = "FTS Category") -> Category:
    category = Category(name=name, description="FTS test category")
    session.add(category)
    session.flush()
    return category


def _make_prompt(
    session: Session,
    user: User,
    category: Category,
    title: str,
    prompt: str = "content",
    note: str | None = None,
) -> Prompt:
    p = Prompt(
        title=title,
        prompt=prompt,
        note=note,
        category_id=category.id,
        user_id=user.id,
    )
    session.add(p)
    session.flush()
    return p


class TestRankingCorrectness:
    """T010: title-weighted-above-body, all-words-above-partial, substring parity."""

    def test_title_match_ranks_above_body_match(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        title_hit = _make_prompt(
            session,
            user,
            category,
            title="Special Widget",
            prompt="unrelated body text",
        )
        body_hit = _make_prompt(
            session,
            user,
            category,
            title="Unrelated Title",
            prompt="contains widget in body",
        )
        session.commit()

        repo = PromptRepository(session)
        results = repo.search(query="widget")

        result_ids = [p.id for p, _ in results]
        assert title_hit.id in result_ids
        assert body_hit.id in result_ids
        assert result_ids.index(title_hit.id) < result_ids.index(body_hit.id)

    def test_all_words_match_ranks_above_partial_match(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        # Matches both terms in the body.
        both_words = _make_prompt(
            session, user, category, title="Doc A", prompt="alpha bravo shared content"
        )
        # Matches only one of the two terms (still included: OR semantics).
        one_word = _make_prompt(
            session,
            user,
            category,
            title="Doc B",
            prompt="alpha only, no second term here",
        )
        session.commit()

        repo = PromptRepository(session)
        results = repo.search(query="alpha bravo")

        result_ids = [p.id for p, _ in results]
        # Partial match is still included (FR-002/FR-003 — OR, not AND).
        assert both_words.id in result_ids
        assert one_word.id in result_ids
        # All-words match ranks above the partial match.
        assert result_ids.index(both_words.id) < result_ids.index(one_word.id)

    def test_word_query_matches_same_prompts_as_substring(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        matching = _make_prompt(
            session,
            user,
            category,
            title="Guide",
            prompt="this mentions gizmo explicitly",
        )
        non_matching = _make_prompt(
            session, user, category, title="Other", prompt="nothing relevant here"
        )
        session.commit()

        repo = PromptRepository(session)
        ranked_ids = {p.id for p, _ in repo.search(query="gizmo")}
        substring_ids = {p.id for p, _ in repo.search(query="gizmo", partial=True)}

        assert ranked_ids == {matching.id}
        assert substring_ids == {matching.id}
        assert non_matching.id not in ranked_ids
        assert non_matching.id not in substring_ids


class TestSortPrecedenceAndPagination:
    """T011: explicit non-relevance ordering wins; pagination is stable; count() matches search()."""

    def test_ranked_false_restores_legacy_ordering(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        # Title match would rank first under FTS; body-only match would rank
        # second. With ranked=False, relevance must NOT determine order —
        # only that both are still returned via the substring path.
        title_hit = _make_prompt(
            session, user, category, title="Term", prompt="unrelated"
        )
        body_hit = _make_prompt(
            session, user, category, title="Unrelated", prompt="term body"
        )
        session.commit()

        repo = PromptRepository(session)
        ranked_ids = [p.id for p, _ in repo.search(query="term", ranked=True)]
        legacy_ids = [p.id for p, _ in repo.search(query="term", ranked=False)]

        # Ranked path puts the title match first (relevance).
        assert ranked_ids.index(title_hit.id) < ranked_ids.index(body_hit.id)
        # Legacy substring path returns the same set without relevance ranking.
        assert set(legacy_ids) == {title_hit.id, body_hit.id}
        assert all(
            context is None for _, context in repo.search(query="term", ranked=False)
        )

    def test_non_ranked_order_breaks_updated_at_ties_by_id(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        created = [
            _make_prompt(
                session,
                user,
                category,
                title=f"Tie {index}",
                prompt="tie body",
            )
            for index in range(3)
        ]
        same_update = datetime(2026, 1, 1, tzinfo=UTC)
        for prompt in created:
            prompt.updated_at = same_update
        session.commit()

        repo = PromptRepository(session)
        page = repo.search(query="tie", ranked=False, limit=2, offset=0)
        next_page = repo.search(query="tie", ranked=False, limit=2, offset=2)

        assert [prompt.id for prompt, _ in page] == [created[2].id, created[1].id]
        assert [prompt.id for prompt, _ in next_page] == [created[0].id]

    def test_browse_and_unranked_search_share_one_order(
        self, fts_dialect_matrix: Session
    ):
        """Both paths order by updated_at (undated last), then id."""
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        prompts = [
            _make_prompt(
                session, user, category, title=f"Order {index}", prompt="order body"
            )
            for index in range(4)
        ]
        timed = datetime(2026, 2, 1, tzinfo=UTC)
        # Two share a timestamp (id decides), two were never updated (go last,
        # newest id first) even though one of them was created most recently.
        prompts[0].updated_at = timed
        prompts[1].updated_at = timed
        prompts[2].updated_at = None
        prompts[3].updated_at = None
        prompts[3].created_at = datetime(2030, 1, 1, tzinfo=UTC)
        session.commit()

        repo = PromptRepository(session)
        expected = [prompts[1].id, prompts[0].id, prompts[3].id, prompts[2].id]
        browse, _total = repo.search_page(limit=10, offset=0)
        search = repo.search(query="order", ranked=False)

        assert [prompt.id for prompt, _ in browse] == expected
        assert [prompt.id for prompt, _ in search] == expected
        # A page boundary follows the same order: no id appears twice.
        first, _ = repo.search_page(limit=2, offset=0)
        second, _ = repo.search_page(limit=2, offset=2)
        assert [p.id for p, _ in first] + [p.id for p, _ in second] == expected

    def test_ranked_pagination_no_duplicates_or_skips(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        created = [
            _make_prompt(
                session, user, category, title=f"Widget {i}", prompt="widget body"
            )
            for i in range(5)
        ]
        session.commit()

        repo = PromptRepository(session)
        page1 = repo.search(query="widget", limit=2, offset=0)
        page2 = repo.search(query="widget", limit=2, offset=2)
        page3 = repo.search(query="widget", limit=2, offset=4)

        all_ids = (
            [p.id for p, _ in page1]
            + [p.id for p, _ in page2]
            + [p.id for p, _ in page3]
        )
        assert len(all_ids) == len(set(all_ids)) == 5
        assert set(all_ids) == {p.id for p in created}

    def test_count_matches_ranked_search_len(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        for i in range(4):
            _make_prompt(
                session, user, category, title=f"Doohickey {i}", prompt="doohickey body"
            )
        _make_prompt(
            session, user, category, title="Unrelated", prompt="nothing to do with it"
        )
        session.commit()

        repo = PromptRepository(session)
        results = repo.search(query="doohickey")
        total = repo.count(query="doohickey")

        assert total == len(results) == 4


class TestFallbackSanitizationAndPhrases:
    """T024: case-sensitive behavior/pagination, operator-only fallback, quoted phrases."""

    def test_case_sensitive_matching_unchanged(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        exact_case = _make_prompt(
            session, user, category, title="Widget", prompt="Gadget content"
        )
        wrong_case = _make_prompt(
            session, user, category, title="widget", prompt="gadget content"
        )
        session.commit()

        repo = PromptRepository(session)
        results = repo.search(query="Gadget", case_sensitive=True)
        result_ids = {p.id for p, _ in results}

        assert result_ids == {exact_case.id}
        assert wrong_case.id not in result_ids
        assert all(context is None for _, context in results)

    def test_case_sensitive_pagination_no_duplicates_or_skips(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        created = [
            _make_prompt(
                session, user, category, title=f"Sprocket {i}", prompt="Sprocket body"
            )
            for i in range(5)
        ]
        # Distractor with the wrong case: must never appear in case-sensitive results.
        _make_prompt(
            session, user, category, title="sprocket lower", prompt="sprocket body"
        )
        session.commit()

        repo = PromptRepository(session)
        page1 = repo.search(query="Sprocket", case_sensitive=True, limit=2, offset=0)
        page2 = repo.search(query="Sprocket", case_sensitive=True, limit=2, offset=2)
        page3 = repo.search(query="Sprocket", case_sensitive=True, limit=2, offset=4)

        all_ids = (
            [p.id for p, _ in page1]
            + [p.id for p, _ in page2]
            + [p.id for p, _ in page3]
        )
        assert len(all_ids) == len(set(all_ids)) == 5
        assert set(all_ids) == {p.id for p in created}

        total = repo.count(query="Sprocket", case_sensitive=True)
        assert total == 5

    def test_operator_only_query_falls_back_without_error(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        _make_prompt(session, user, category, title="Anything", prompt="body text")
        session.commit()

        repo = PromptRepository(session)
        # Punctuation/operator-only input sanitizes to empty (FR-011); must not raise.
        results = repo.search(query='*** :: -- "" ()')
        total = repo.count(query='*** :: -- "" ()')

        assert results == []
        assert total == 0

    def test_embedded_operator_char_in_token_does_not_error(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        _make_prompt(session, user, category, title="Foobar widget", prompt="body text")
        session.commit()

        repo = PromptRepository(session)
        # Operator characters embedded mid-token (not just at the edges) must be
        # stripped before reaching FTS5 MATCH / to_tsquery, per FR-011.
        results = repo.search(query="foo&bar")
        total = repo.count(query="foo&bar")

        assert total == len(results)

    @pytest.mark.parametrize("case_sensitive", [False, True])
    @pytest.mark.parametrize(
        ("query", "title", "decoy"),
        [
            ("code-review", "code-review", "codereview"),
            ("std::vector", "std::vector", "stdvector"),
            ("code-review", "code review", "review code"),
            ("foo-'bar", "foo bar", "foo other bar"),
            ("foo-'bar", "foo 'bar", "foobar"),
            ("a-b-c", "a b c", "a c b"),
            ("it's-ok", "it s ok", "it ok"),
            ("foo-'", "foo", "foobar"),
            # Keep combining marks and engine-specific tokens intact.
            ("fe\u0302te-bleue", "fe\u0302te bleue", "fe te bleue"),
            ("release-1.2", "release 1.2", "release 1.3"),
            ("foo-example.com", "foo example.com", "foo example.org"),
            ("-foo", "foo", "foobar"),
            ("C++", "C", "CPU"),
        ],
    )
    def test_punctuation_inside_a_term_preserves_word_boundaries(
        self,
        fts_dialect_matrix: Session,
        query: str,
        title: str,
        decoy: str,
        case_sensitive: bool,
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        hit = _make_prompt(session, user, category, title=title)
        _make_prompt(session, user, category, title=decoy)
        _make_prompt(session, user, category, title="code only or vector only")
        session.commit()

        items, total = PromptRepository(session).search_page(
            query=query, case_sensitive=case_sensitive
        )

        assert [p.id for p, _ in items] == [hit.id]
        assert total == 1

    def test_split_term_and_bare_term_match_independently(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        body_hit = _make_prompt(
            session, user, category, title="Guide", prompt="start a code review"
        )
        bare_hit = _make_prompt(session, user, category, title="deploy")
        _make_prompt(session, user, category, title="code awaiting review")
        session.commit()

        items, total = PromptRepository(session).search_page(query="code-review deploy")

        assert {p.id for p, _ in items} == {body_hit.id, bare_hit.id}
        assert total == 2

    def test_quoted_phrase_matches_as_a_unit(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)

        phrase_hit = _make_prompt(
            session, user, category, title="Doc", prompt="please quick brown fox jumps"
        )
        words_out_of_order = _make_prompt(
            session,
            user,
            category,
            title="Doc2",
            prompt="a fox that is brown and quick",
        )
        session.commit()

        repo = PromptRepository(session)
        results = repo.search(query='"quick brown fox"')
        result_ids = {p.id for p, _ in results}

        assert phrase_hit.id in result_ids
        assert words_out_of_order.id not in result_ids


class TestSearchPageConsistency:
    """Issue #140: rows and total come from one criteria set and one FTS lookup."""

    def test_rows_and_total_agree_across_pages(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        for i in range(5):
            _make_prompt(session, user, category, title=f"Widget {i}")
        session.commit()

        repo = PromptRepository(session)
        seen = []
        for offset in (0, 2, 4, 10):  # last offset is out of range
            items, total = repo.search_page(query="widget", limit=2, offset=offset)
            assert total == 5
            seen += [p.id for p, _ in items]
        assert len(seen) == len(set(seen)) == 5

    def test_no_match_reports_zero_total(self, fts_dialect_matrix: Session):
        session = fts_dialect_matrix
        user = _make_user(session)
        _make_prompt(session, user, _make_category(session), title="Something")
        session.commit()

        page = PromptRepository(session).search_page(query="nonexistentterm")
        assert page.items == []
        assert page.total == 0

    def test_native_matching_runs_once_per_page_request(
        self, fts_dialect_matrix: Session, monkeypatch
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        _make_prompt(session, user, _make_category(session), title="Widget")
        session.commit()

        repo = PromptRepository(session)
        calls = []
        original = repo._fts_matches
        monkeypatch.setattr(
            repo, "_fts_matches", lambda q: calls.append(q) or original(q)
        )
        repo.search_page(query="widget", limit=10)
        assert len(calls) == 1

    def test_fts_error_falls_back_for_rows_and_total(
        self, fts_dialect_matrix: Session, monkeypatch
    ):
        from sqlalchemy.exc import OperationalError

        session = fts_dialect_matrix
        user = _make_user(session)
        _make_prompt(session, user, _make_category(session), title="Widget one")
        session.commit()

        repo = PromptRepository(session)

        def boom(_query):
            # A real failing statement: on PostgreSQL this aborts the
            # transaction unless the lookup is isolated in a savepoint.
            try:
                session.execute(text("SELECT * FROM table_that_does_not_exist"))
            except Exception as exc:
                raise OperationalError("stmt", {}, exc) from exc

        monkeypatch.setattr(repo, "_fts_matches", boom)
        items, total = repo.search_page(query="widget")
        assert total == 1
        assert [p.title for p, _ in items] == ["Widget one"]
        # Session remains usable after the fallback.
        assert repo.count(query="widget") == 1

    def test_unparseable_query_falls_back_with_one_quiet_line(
        self, fts_dialect_matrix: Session, monkeypatch, caplog
    ):
        """#322: a query the engine rejects logs no traceback and still matches."""
        import logging

        from sqlalchemy.exc import OperationalError

        session = fts_dialect_matrix
        user = _make_user(session)
        _make_prompt(session, user, _make_category(session), title="Widget one")
        session.commit()

        repo = PromptRepository(session)

        def reject(_query):
            raise OperationalError(
                "stmt", {}, sqlite3.OperationalError('fts5: syntax error near "\'"')
            )

        monkeypatch.setattr(repo, "_fts_matches", reject)
        _repo_logger.disabled = False  # the FTS fixture runs alembic, which disables it
        with caplog.at_level(logging.DEBUG, logger=_repo_logger.name):
            _, total = repo.search_page(query="widget")

        assert total == 1
        records = [r for r in caplog.records if "FTS query" in r.getMessage()]
        assert len(records) == 1
        assert records[0].levelno == logging.INFO
        assert records[0].exc_info is None
        assert "syntax error" in records[0].getMessage()

    def test_unexpected_fts_error_logs_error_with_traceback(
        self, fts_dialect_matrix: Session, monkeypatch, caplog
    ):
        import logging

        from sqlalchemy.exc import OperationalError

        session = fts_dialect_matrix
        user = _make_user(session)
        _make_prompt(session, user, _make_category(session), title="Widget one")
        session.commit()

        repo = PromptRepository(session)

        def boom(_query):
            raise OperationalError("stmt", {}, Exception("connection reset"))

        monkeypatch.setattr(repo, "_fts_matches", boom)
        _repo_logger.disabled = False  # the FTS fixture runs alembic, which disables it
        with caplog.at_level(logging.DEBUG, logger=_repo_logger.name):
            _, total = repo.search_page(query="widget")

        assert total == 1
        records = [r for r in caplog.records if "FTS query failed" in r.getMessage()]
        assert len(records) == 1
        assert records[0].levelno == logging.ERROR
        assert records[0].exc_info is not None

    def test_syntax_error_classification(self):
        import sqlite3

        from sqlalchemy.exc import OperationalError

        from src.db.repositories.prompt_repository import _fts_syntax_error_reason

        class PgSyntax(Exception):
            sqlstate = "42601"

        class PgOther(Exception):
            sqlstate = "08006"

        syntax = OperationalError(
            "s", {}, sqlite3.OperationalError('fts5: syntax error near "\'"')
        )
        assert _fts_syntax_error_reason(syntax) is not None
        other = OperationalError("s", {}, sqlite3.OperationalError("disk I/O error"))
        assert _fts_syntax_error_reason(other) is None
        assert (
            _fts_syntax_error_reason(OperationalError("s", {}, PgSyntax("bad\nx")))
            == "bad"
        )
        assert _fts_syntax_error_reason(OperationalError("s", {}, PgOther("x"))) is None

    def test_unranked_and_case_sensitive_totals_match_rows(
        self, fts_dialect_matrix: Session
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        for i in range(3):
            _make_prompt(session, user, category, title=f"Gadget {i}")
        _make_prompt(session, user, category, title="gadget lower")
        session.commit()

        repo = PromptRepository(session)
        items, total = repo.search_page(query="Gadget", case_sensitive=True, limit=2)
        assert (len(items), total) == (2, 3)
        items, total = repo.search_page(query="gadget", ranked=False, limit=10)
        assert (len(items), total) == (4, 4)


class TestPartialSearch:
    """Issue #142: partial matching and case sensitivity are independent."""

    @pytest.mark.parametrize(
        ("query", "partial", "case_sensitive", "found"),
        [
            ("orchidée", False, False, True),
            ("ORCHIDÉE", False, False, True),
            ("orchid", False, False, False),
            ("chid", False, False, False),
            ("orchid", True, False, True),
            ("chid", True, False, True),
            ("CHID", True, False, True),
            ("IDÉE", True, False, True),
            ("chid", True, True, True),
            ("CHID", True, True, False),
            ("orchidée", False, True, True),
            ("Orchidée", False, True, False),
            ("chid", False, True, False),
        ],
    )
    @pytest.mark.parametrize("field", ["title", "prompt", "note"])
    def test_matching_modes(
        self,
        fts_dialect_matrix: Session,
        field: str,
        query: str,
        partial: bool,
        case_sensitive: bool,
        found: bool,
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        values = {"title": "Other", "prompt": "content", "note": None}
        values[field] = "orchidée"
        _make_prompt(session, user, category, **values)
        session.commit()

        for ranked in (True, False):
            items, total = PromptRepository(session).search_page(
                query=query,
                partial=partial,
                case_sensitive=case_sensitive,
                ranked=ranked,
            )

            assert len(items) == total == int(found)

    @pytest.mark.parametrize(
        ("query", "found"),
        [
            ("Alpha missing", True),
            ('"Alpha Beta"', True),
            ('"alpha beta"', False),
            ("Alph", False),
        ],
    )
    def test_case_sensitive_words_and_phrases(
        self, fts_dialect_matrix: Session, query: str, found: bool
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        _make_prompt(session, user, category, title="Alpha Beta")
        session.commit()

        results = PromptRepository(session).search(query=query, case_sensitive=True)

        assert bool(results) is found

    @pytest.mark.parametrize("case_sensitive", [False, True])
    def test_partial_query_has_no_wildcards(
        self, fts_dialect_matrix: Session, case_sensitive: bool
    ):
        session = fts_dialect_matrix
        user = _make_user(session)
        category = _make_category(session)
        literal = _make_prompt(session, user, category, title="50%_off")
        _make_prompt(session, user, category, title="50 percent off")
        session.commit()

        results = PromptRepository(session).search(
            query="%_", partial=True, case_sensitive=case_sensitive
        )

        assert [p.id for p, _ in results] == [literal.id]
