# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Helpers for turning Pydantic validation errors into JSON responses."""

import json
from typing import Any

from pydantic import ValidationError


def validation_error_details(error: ValidationError) -> list[dict[str, Any]]:
    """Return the error list of a ValidationError in a JSON-safe form.

    ``ValidationError.errors()`` keeps the original exception from a custom
    validator in ``ctx["error"]``, which the JSON encoder cannot serialise.
    """
    return json.loads(error.json(include_url=False, include_context=False))
