# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Database session management for PromptVault.

This module provides SQLAlchemy engine and session factory configuration.
It handles both PostgreSQL and SQLite databases with appropriate connection
pooling and session lifecycle management.

Usage:
    # Context manager approach (recommended for service layer)
    from src.db.session import get_db_session

    with get_db_session() as session:
        # Perform database operations
        prompt = session.query(Prompt).first()
        # Auto-commits on success, auto-rolls back on exception

    # FastAPI dependency injection approach
    from src.db.session import get_db

    @app.get("/prompts")
    def list_prompts(db: Session = Depends(get_db)):
        return db.query(Prompt).all()
"""

import logging
from collections.abc import Generator
from contextlib import contextmanager
from time import perf_counter

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from src.db.config import db_settings
from src.db.repositories.endpoint_metrics_repository import METRICS_WRITE

logger = logging.getLogger(__name__)


_SQL_OPERATIONS = frozenset(
    {
        "SELECT",
        "INSERT",
        "UPDATE",
        "DELETE",
        "WITH",
        "CREATE",
        "ALTER",
        "DROP",
        "PRAGMA",
        "EXPLAIN",
        "TRUNCATE",
        "REPLACE",
    }
)


def install_slow_query_logging(target: Engine, threshold_ms: int) -> None:
    """Time individual cursor calls on the primary engine."""
    if threshold_ms == 0:
        return

    @event.listens_for(target, "before_cursor_execute")
    def start(conn, cursor, statement, parameters, context, executemany):
        if context is not None and not context.execution_options.get(METRICS_WRITE):
            tokens = statement.split(None, 1)
            operation = tokens[0].upper() if tokens else "other"
            context._promptvault_slow_query = (
                perf_counter(),
                operation if operation in _SQL_OPERATIONS else "other",
            )

    def finish(context, outcome: str) -> None:
        timing = getattr(context, "_promptvault_slow_query", None)
        if timing is None:
            return
        del context._promptvault_slow_query
        started, operation = timing
        duration_ms = (perf_counter() - started) * 1000
        if duration_ms > threshold_ms:
            logger.warning(
                "Slow database execution (%s, %s): %.2f ms (threshold %d ms)",
                operation,
                outcome,
                duration_ms,
                threshold_ms,
                extra={
                    "event": "db.query.slow",
                    "duration_ms": round(duration_ms, 2),
                    "threshold_ms": threshold_ms,
                    "operation": operation,
                    "outcome": outcome,
                    "_omit_request_context": True,
                },
            )

    @event.listens_for(target, "after_cursor_execute")
    def succeeded(conn, cursor, statement, parameters, context, executemany):
        finish(context, "success")

    @event.listens_for(target, "handle_error")
    def failed(exception_context):
        finish(exception_context.execution_context, "failure")


# Create SQLAlchemy engine with appropriate configuration
engine_kwargs = db_settings.get_engine_kwargs()

engine = create_engine(db_settings.sqlalchemy_url, **engine_kwargs)
install_slow_query_logging(engine, db_settings.DB_SLOW_QUERY_THRESHOLD_MS)

# Log database connection info
logger.info(f"Database engine created: {db_settings.database_type}")
if db_settings.DB_ECHO:
    logger.info("SQL query logging is ENABLED")


# SQLite-specific configuration
if db_settings.is_sqlite:

    @event.listens_for(engine, "connect")
    def set_sqlite_pragma(dbapi_conn, connection_record):
        """Enable foreign key constraints for SQLite.

        SQLite doesn't enforce foreign key constraints by default.
        This event handler enables them for each new connection.
        """
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()
        logger.debug("SQLite PRAGMA foreign_keys enabled")


# Create session factory
# autocommit=False: Transactions must be explicitly committed
# autoflush=False: Changes aren't automatically flushed to DB
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@contextmanager
def get_db_session() -> Generator[Session]:
    """Context manager for database sessions with automatic transaction management.

    This is the recommended approach for service layer code. It automatically
    handles commit/rollback and session cleanup.

    Yields:
        Session: SQLAlchemy session object

    Example:
        with get_db_session() as session:
            prompt = Prompt(title="Example", prompt="Test")
            session.add(prompt)
            # Auto-commits on success
        # Session automatically closed

    Raises:
        Exception: Any database exception (session will auto-rollback)
    """
    session = SessionLocal()
    try:
        yield session
        session.commit()
        logger.debug("Database session committed successfully")
    except Exception as e:
        session.rollback()
        logger.error(f"Database session rolled back due to error: {e}")
        raise
    finally:
        session.close()
        logger.debug("Database session closed")


def get_db() -> Generator[Session]:
    """FastAPI dependency for database sessions.

    This function is designed to be used with FastAPI's Depends() injection.
    Unlike get_db_session(), this does NOT auto-commit. The caller is
    responsible for committing transactions.

    Yields:
        Session: SQLAlchemy session object

    Example:
        @router.post("/prompts")
        def create_prompt(
            prompt_data: PromptCreateRequest,
            db: Session = Depends(get_db)
        ):
            prompt = Prompt(**prompt_data.dict())
            db.add(prompt)
            db.commit()
            return prompt

    Note:
        The session is automatically closed after the request completes,
        but you must manually call db.commit() or db.rollback().
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        try:
            db.close()
            logger.debug("FastAPI database dependency session closed")
        except Exception as exc:
            logger.warning(
                "FastAPI database dependency session close failed", exc_info=exc
            )


def create_all_tables():
    """Create all database tables based on SQLAlchemy models.

    This is a utility function for development and testing. In production,
    use Alembic migrations instead.

    Warning:
        This does NOT drop existing tables. Use with caution.
    """
    from src.db.base import Base

    Base.metadata.create_all(bind=engine)
    logger.info("All database tables created")


def drop_all_tables():
    """Drop all database tables.

    WARNING: This permanently deletes all data. Use only in development/testing.

    Raises:
        RuntimeError: If attempted in production environment
    """
    if not db_settings.is_sqlite or "test" not in db_settings.DATABASE_URL.lower():
        raise RuntimeError(
            "drop_all_tables() can only be used with test databases. "
            "Use Alembic migrations for production schema changes."
        )

    from src.db.base import Base

    Base.metadata.drop_all(bind=engine)
    logger.warning("All database tables dropped")
