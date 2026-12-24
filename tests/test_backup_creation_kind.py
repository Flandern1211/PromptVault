# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Backups are always full: any other kind is refused before work starts."""

from unittest.mock import MagicMock

import pytest

from src.services.backup_creation_service import BackupCreationService


@pytest.mark.parametrize("kind", ["incremental", "daily", "weekly", "monthly", ""])
def test_create_backup_rejects_a_kind_other_than_full(tmp_path, kind):
    metadata_store = MagicMock()
    service = BackupCreationService(str(tmp_path), metadata_store)

    with pytest.raises(ValueError, match="only 'full' backups"):
        service.create_backup("name", "admin", lambda: "admin", backup_kind=kind)

    metadata_store.save_metadata_to_db.assert_not_called()
    assert list(tmp_path.iterdir()) == []
