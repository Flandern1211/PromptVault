# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Manage endpoint metrics, session cleanup, and backup scheduling at startup."""

from fastapi import FastAPI
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import QueuePool

from src.config.auth_config import auth_settings
from src.db.config import db_settings
from src.db.repositories.endpoint_metrics_repository import (
    WRITE_TIMEOUT_MS,
    EndpointMetricsRepository,
)
from src.db.repositories.user_repository import UserRepository
from src.db.session import SessionLocal
from src.services.endpoint_metrics_service import EndpointMetrics
from src.services.logging_service import logging_service

logger = logging_service.get_logger(__name__)

_session_cleanup_scheduler = None


def _warn_if_db_echo_in_production() -> None:
    if (
        db_settings.DB_ECHO
        and auth_settings.environment.strip().lower() == "production"
    ):
        logger.warning(
            "DB_ECHO=true in production logs every SQL statement. "
            "Set DB_ECHO=false and restart."
        )


def _warn_if_anonymous_database_has_users() -> None:
    if auth_settings.auth_enabled:
        return

    try:
        with SessionLocal() as session:
            has_users = UserRepository(session).has_non_system_users()
    except SQLAlchemyError:
        logger.warning(
            "AUTH_ENABLED=false and startup could not verify whether the database "
            "contains user accounts. Use AUTH_ENABLED=true for databases with users."
        )
        return

    if has_users:
        logger.warning(
            "AUTH_ENABLED=false and the database contains user accounts. "
            "Private prompts and backups are accessible without signing in, "
            "and anonymous visitors can create backups. Set AUTH_ENABLED=true "
            "and restart to restore access controls."
        )


def register_lifecycle_events(app: FastAPI) -> None:
    """Register startup/shutdown handlers that manage the session cleanup
    scheduler and load persisted backup schedule jobs.
    """

    @app.on_event("startup")
    async def startup_configuration_checks() -> None:
        _warn_if_db_echo_in_production()
        _warn_if_anonymous_database_has_users()

    @app.on_event("startup")
    async def startup_endpoint_metrics() -> None:
        try:
            # Give metrics their own small pool so application-pool contention
            # cannot consume the writer's shutdown budget.
            connect_args = (
                {"timeout": WRITE_TIMEOUT_MS / 1000}
                if db_settings.is_sqlite
                else {
                    "connect_timeout": 2,
                    "options": f"-c lock_timeout=500 -c statement_timeout={WRITE_TIMEOUT_MS}",
                }
            )
            metrics_engine = create_engine(
                db_settings.sqlalchemy_url,
                poolclass=QueuePool,
                pool_size=2,
                max_overflow=0,
                pool_timeout=0.5,
                connect_args=connect_args,
                hide_parameters=True,
            )
            collector = EndpointMetrics(
                EndpointMetricsRepository(metrics_engine), metrics_engine
            )
            collector.start()
            app.state.endpoint_metrics = collector
        except Exception:
            logger.warning("Endpoint metrics initialization failed")

    @app.on_event("shutdown")
    async def shutdown_endpoint_metrics() -> None:
        collector = getattr(app.state, "endpoint_metrics", None)
        if collector is not None:
            app.state.endpoint_metrics = None
            await collector.close()

    @app.on_event("startup")
    async def startup_scheduler():
        """Initialize and start the session cleanup scheduler on app startup."""
        global _session_cleanup_scheduler

        try:
            from src.scheduler.session_cleanup import SessionCleanupScheduler
            from src.scheduler.trash_cleanup import purge_trash
            from src.web.routers.scheduler import set_scheduler

            # Create scheduler instance
            _session_cleanup_scheduler = SessionCleanupScheduler(
                session_factory=SessionLocal,
                config=auth_settings,
                cleanup_interval_hours=auth_settings.cleanup_interval_hours,
                batch_size=auth_settings.cleanup_batch_size,
                trash_cleanup=purge_trash,
            )

            # Register with router for dependency injection
            set_scheduler(_session_cleanup_scheduler)

            # Start the scheduler
            _session_cleanup_scheduler.start()
            logger.info("Daily Trash cleanup registered")

            # Run an immediate sweep so expired sessions don't accumulate when the
            # process restarts before the first scheduled interval elapses (common
            # in dev, where the app rarely stays up for a full cleanup_interval_hours).
            startup_cleanup_result = _session_cleanup_scheduler.run_cleanup_now()
            logger.info(
                "✓ Startup session cleanup sweep completed "
                f"(deleted: {startup_cleanup_result.get('deleted', 0)})"
            )

            logger.info(
                "✓ Session cleanup scheduler initialized and started "
                f"(interval: {auth_settings.cleanup_interval_hours}h, "
                f"batch_size: {auth_settings.cleanup_batch_size})"
            )

        except ImportError as e:
            logger.warning(f"Scheduler imports not available: {e}")
        except Exception as e:
            logger.error(f"Failed to initialize scheduler: {e}", exc_info=True)

        try:
            from src.scheduler.backup_scheduler import register_backup_jobs

            register_backup_jobs()
            logger.info("✓ Backup schedule loaded and registered from database")
        except Exception as e:
            logger.error(f"Failed to register backup jobs: {e}", exc_info=True)

    @app.on_event("shutdown")
    async def shutdown_scheduler():
        """Gracefully shutdown the session cleanup scheduler on app shutdown."""
        global _session_cleanup_scheduler

        if _session_cleanup_scheduler is not None:
            try:
                _session_cleanup_scheduler.stop()
                logger.info("✓ Session cleanup scheduler stopped gracefully")
            except Exception as e:
                logger.error(f"Error stopping scheduler: {e}", exc_info=True)
