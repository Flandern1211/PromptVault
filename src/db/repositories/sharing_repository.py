# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Sharing repository for PromptVault.

Data access layer for PromptShare — per-prompt sharing grants between users.
"""

from sqlalchemy import func
from sqlalchemy.orm import Session

from src.db.models import Prompt, PromptShare
from src.db.repositories.base import BaseRepository


class SharingRepository(BaseRepository[PromptShare]):
    """Repository for PromptShare grants.

    Provides create-or-update-in-place (upsert), revocation, and the two
    lookup directions (by prompt, by grantee) needed for grant review and
    visibility scoping.
    """

    def __init__(self, session: Session):
        """Initialize SharingRepository.

        Args:
            session: Database session
        """
        super().__init__(PromptShare, session)

    def upsert(
        self,
        prompt_id: int,
        grantee_user_id: str,
        permission: str,
        granted_by: str | None,
    ) -> PromptShare:
        """Create a grant, or update its permission in place if one exists.

        Args:
            prompt_id: Prompt being shared
            grantee_user_id: User receiving access
            permission: 'read' or 'edit'
            granted_by: User id creating/updating the grant (may be None)

        Returns:
            The created or updated PromptShare
        """
        existing = (
            self.session.query(PromptShare)
            .filter(
                PromptShare.prompt_id == prompt_id,
                PromptShare.grantee_user_id == grantee_user_id,
            )
            .first()
        )
        if existing:
            existing.permission = permission
            existing.granted_by = granted_by
            self.session.flush()
            return existing

        share = PromptShare(
            prompt_id=prompt_id,
            grantee_user_id=grantee_user_id,
            permission=permission,
            granted_by=granted_by,
        )
        self.session.add(share)
        self.session.flush()
        return share

    def revoke(self, prompt_id: int, grantee_user_id: str) -> bool:
        """Revoke a grant.

        Args:
            prompt_id: Prompt the grant belongs to
            grantee_user_id: Grantee whose access is being revoked

        Returns:
            True if a grant was found and removed, False otherwise
        """
        existing = (
            self.session.query(PromptShare)
            .filter(
                PromptShare.prompt_id == prompt_id,
                PromptShare.grantee_user_id == grantee_user_id,
            )
            .first()
        )
        if not existing:
            return False
        self.session.delete(existing)
        self.session.flush()
        return True

    def list_for_prompt(self, prompt_id: int) -> list[PromptShare]:
        """List all grants on a prompt (grant review).

        Args:
            prompt_id: Prompt to list grants for

        Returns:
            List of PromptShare grants
        """
        return (
            self.session.query(PromptShare)
            .join(PromptShare.prompt)
            .filter(Prompt.trashed_at.is_(None))
            .filter(PromptShare.prompt_id == prompt_id)
            .all()
        )

    def list_for_grantee(self, user_id: str) -> list[PromptShare]:
        """List all grants made to a user.

        Args:
            user_id: Grantee user id

        Returns:
            List of PromptShare grants
        """
        return (
            self.session.query(PromptShare)
            .join(PromptShare.prompt)
            .filter(Prompt.trashed_at.is_(None))
            .filter(PromptShare.grantee_user_id == user_id)
            .all()
        )

    def count_by_prompt(self, prompt_ids: list[int]) -> dict[int, int]:
        """Count grants for a page of visible prompts."""
        if not prompt_ids:
            return {}
        return dict(
            self.session.query(PromptShare.prompt_id, func.count())
            .filter(PromptShare.prompt_id.in_(prompt_ids))
            .group_by(PromptShare.prompt_id)
            .all()
        )

    def count_all(self, *, item_type: str | None = None) -> int:
        """Count sharing grants, optionally restricted to one item type."""
        query = (
            self.session.query(PromptShare)
            .join(PromptShare.prompt)
            .filter(Prompt.trashed_at.is_(None))
        )
        if item_type is not None:
            query = query.filter(Prompt.item_type == item_type)
        return query.count()

    def permission_for(self, prompt_id: int, user_id: str) -> str | None:
        """Get the effective grant permission for a (prompt, user) pair.

        Hot path for authorization checks.

        Args:
            prompt_id: Prompt id
            user_id: User id

        Returns:
            'read' or 'edit' if a grant exists, otherwise None
        """
        share = (
            self.session.query(PromptShare)
            .join(PromptShare.prompt)
            .filter(Prompt.trashed_at.is_(None))
            .filter(
                PromptShare.prompt_id == prompt_id,
                PromptShare.grantee_user_id == user_id,
            )
            .first()
        )
        return share.permission if share else None
