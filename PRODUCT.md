<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People and teams use PromptVault to maintain reusable AI prompts. Administrators of authenticated deployments manage access and operate the instance.

## Product Purpose

Give users a single place to organize, find, edit, version, share, and back up AI prompts. Prompt history lets users see what changed and recover previous content.

## Operating Context

PromptVault is self-hosted and supports PostgreSQL and SQLite. It can run with optional authentication. Where authentication is enabled, administration uses role-based access and prompt owners can grant read or edit access.

## Capabilities and Constraints

The web app supports localization and System, Light, and Dark themes. Administrative tools use the existing application shell. For the planned endpoint observability page, administrators need operational metrics about HTTP requests over a rolling 24-hour window. Its approved scope and access rules are recorded in [issue #222](https://github.com/Medenor/PromptVault/issues/222).

## Evidence on Hand

The [project readme](README.md) documents the product and includes screenshots. Existing admin interfaces are represented by the [users](src/web/templates/admin/users.html) and [sessions](src/web/templates/admin/sessions.html) templates.
