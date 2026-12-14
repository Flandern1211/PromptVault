# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Move, restore and purge prompt graphs in caller-owned transactions."""

from datetime import UTC, datetime, timedelta
from hmac import compare_digest
from math import ceil
from uuid import uuid4

from sqlalchemy.orm import Session

from src.db.models import Prompt, User
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.trash_repository import (
    TrashAuditRepository,
    TrashOperationRepository,
)
from src.db.search.fts import active_dialect
from src.services.logging_service import logging_service

logger = logging_service.get_logger(__name__)
RETENTION = timedelta(days=30)
_AUDIT_LABELS = {
    "trash": "trash.auditMove",
    "undo": "trash.auditUndo",
    "restore": "trash.auditRestore",
    "delete": "trash.auditDelete",
    "purge": "trash.auditPurge",
}


class TrashNotFound(Exception):
    pass


class TrashConflict(Exception):
    pass


class InvalidTrashTargets(Exception):
    def __init__(self, invalid_ids: list[int]):
        self.invalid_ids = invalid_ids


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def publish_trash_audits(session: Session, batch_size: int = 100) -> None:
    """Deliver pending history using stable event IDs for consumer deduplication."""
    try:
        while True:
            if active_dialect(session) == "sqlite":
                PromptRepository(session).lock_for_trash_write()
            events = TrashAuditRepository(session).pending(batch_size)
            for event in events:
                logging_service.log_audit_event(event_id=event.id, **event.payload)
                event.published_at = datetime.now(UTC)
            session.commit()
            if not events:
                return
    except Exception:
        session.rollback()
        logger.exception("Trash audit publication deferred")


class TrashService:
    def __init__(self, session: Session):
        self.session = session
        self.prompts = PromptRepository(session)
        self.operations = TrashOperationRepository(session)
        self.audit = TrashAuditRepository(session)

    @staticmethod
    def can_manage(prompt: Prompt, actor: User | None) -> bool:
        return actor is None or actor.role == "admin" or prompt.user_id == actor.id

    def _record(
        self, prompt: Prompt, action: str, actor: str | None, operation_id: str
    ) -> None:
        label = _AUDIT_LABELS[action]
        details = {}
        if prompt.item_type == "skill" and action in {"trash", "delete", "purge"}:
            from src.services.skills.skill_service import skill_deletion_audit_fields

            details = skill_deletion_audit_fields(prompt, action)
            action = "delete"
        self.audit.record(
            action=f"{prompt.item_type}.{action}",
            resource_type=prompt.item_type,
            resource_id=str(prompt.id),
            actor=actor,
            operation_id=operation_id,
            label_key=label,
            **details,
        )

    def move(self, ids: list[int], actor: User | None, binding: str | None) -> str:
        self.prompts.lock_for_trash_write()
        items = self.prompts.lock_trash_targets(ids, in_trash=False)
        allowed = {item.id for item in items if self.can_manage(item, actor)}
        invalid = [item_id for item_id in ids if item_id not in allowed]
        if invalid:
            raise InvalidTrashTargets(invalid)
        return self.stage_move(items, actor, binding)

    def stage_move(
        self, items: list[Prompt], actor: User | None, binding: str | None = None
    ) -> str:
        """Move validated items under the caller's existing write lock."""
        now = datetime.now(UTC)
        operation_id = str(uuid4())
        actor_id = actor.id if actor else None
        self.operations.create(
            id=operation_id,
            actor_user_id=actor_id,
            session_binding_digest=binding if actor is None else None,
            entity_type=items[0].item_type if len(items) == 1 else "selection",
            target_ids=[item.id for item in items],
            created_at=now,
            state="pending",
        )
        self.prompts.set_trash_state(items, at=now, operation_id=operation_id)
        for item in items:
            self._record(item, "trash", actor.username if actor else None, operation_id)
        return operation_id

    def undo(
        self, operation_id: str, actor: User | None, binding: str | None
    ) -> list[int]:
        self.prompts.lock_for_trash_write()
        operation = self.operations.lock_operation(operation_id)
        if operation is None:
            raise TrashNotFound
        if actor is not None:
            authorized = operation.actor_user_id == actor.id
        else:
            authorized = (
                operation.actor_user_id is None
                and operation.session_binding_digest is not None
                and binding is not None
                and compare_digest(operation.session_binding_digest, binding)
            )
        if not authorized:
            raise TrashNotFound

        items = self.prompts.lock_trash_targets(operation.target_ids, in_trash=True)
        if (
            operation.state != "pending"
            or len(items) != len(operation.target_ids)
            or any(
                item.trash_operation_id != operation_id
                or not self.can_manage(item, actor)
                for item in items
            )
        ):
            raise TrashConflict
        self.prompts.set_trash_state(items, at=None, operation_id=None)
        operation.state = "undone"
        for item in items:
            self._record(item, "undo", actor.username if actor else None, operation_id)
        return operation.target_ids

    def list_entries(self, actor: User | None, offset: int, limit: int) -> dict:
        owner_id = actor.id if actor and actor.role != "admin" else None
        rows, total = self.prompts.list_trash(
            owner_id=owner_id, offset=offset, limit=limit
        )
        now = datetime.now(UTC)
        items = []
        for item, version_count in rows:
            assert item.trashed_at is not None
            trashed_at = _utc(item.trashed_at)
            items.append(
                {
                    "id": item.id,
                    "item_type": item.item_type,
                    "title": item.title,
                    "trashed_at": trashed_at,
                    "days_remaining": max(
                        0, ceil((trashed_at + RETENTION - now) / timedelta(days=1))
                    ),
                    "version_count": version_count,
                    "operation_id": item.trash_operation_id,
                }
            )
        return {"items": items, "total": total, "offset": offset, "limit": limit}

    def _lock_entry(self, item_id: int, actor: User | None) -> Prompt:
        self.prompts.lock_for_trash_write()
        owner_id = actor.id if actor and actor.role != "admin" else None
        items = self.prompts.lock_trash_targets(
            [item_id], in_trash=True, owner_id=owner_id
        )
        if not items:
            raise TrashNotFound
        return items[0]

    def restore(self, item_id: int, actor: User | None) -> dict:
        item = self._lock_entry(item_id, actor)
        operation_id = item.trash_operation_id
        assert operation_id is not None
        self.prompts.set_trash_state([item], at=None, operation_id=None)
        self._record(item, "restore", actor.username if actor else None, operation_id)
        return {"id": item.id, "item_type": item.item_type}

    def delete_permanently(
        self,
        item_id: int,
        operation_id: str,
        actor: User | None,
        *,
        cutoff: datetime | None = None,
    ) -> None:
        item = self._lock_entry(item_id, actor)
        assert item.trashed_at is not None
        if item.trash_operation_id != operation_id or (
            cutoff is not None and _utc(item.trashed_at) > cutoff
        ):
            raise TrashConflict
        action = "purge" if cutoff is not None else "delete"
        identity = (
            "scheduler" if cutoff is not None else actor.username if actor else None
        )
        self._record(item, action, identity, operation_id)
        if item.shares:
            self.audit.record(
                action=f"prompt.shares.destroyed_by_trash_{action}",
                resource_type="prompt_share",
                resource_id=str(item.id),
                active_shares_count=len(item.shares),
                actor=identity,
                operation_id=operation_id,
                label_key="trash.auditGrants",
            )
        self.prompts.delete(item.id)
