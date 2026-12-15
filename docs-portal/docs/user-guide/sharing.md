---
title: Sharing Prompts
sidebar_position: 3
---

# Sharing Prompts

PromptVault supports sharing individual prompts with specific teammates, with fine-grained read/edit access control.

## Granting Access {#granting-access}

From the **Sharing** tab in a prompt’s reading pane, you can grant a teammate one of two access levels:

- **Read**: view the prompt and its version history.
- **Edit**: everything Read allows, plus editing the prompt's content, category, and tags, and reverting to a previous version.

Neither level allows deleting the prompt, re-sharing it with others, toggling favorite status, or transferring ownership — those remain owner-only actions. The recipient picker searches active users by username or email prefix, but never displays or exposes email addresses in the results.

## Revoking Access {#revoking-access}

Owners can change a person’s permission or revoke their access from the **Sharing** tab.

## Finding Shared Prompts {#finding-shared-prompts}

The **Shared with me** view in the top bar shows prompts other people have shared with you. Shared rows display the owner’s name. Recipients can see their own permission in the **Sharing** tab. Each row shows **Private**, **Shared with N**, or **Public (legacy)**.

## Legacy Public Prompts {#legacy-public-prompts}

Prompts created before sharing was introduced are grandfathered as **"Public (legacy)"** — visible to every authenticated user, not just people explicitly granted access — and are badged differently from an explicit share. An owner or admin can make a legacy-public prompt private via a "Make private" action; this is a one-way transition with no way to re-publish it as legacy-public afterward, so treat it as a deliberate decision rather than a display toggle.

Prompts created after sharing was introduced default to **private**: visible only to their owner, admins, and anyone explicitly granted access.

## Export/Import and Sharing {#exportimport-and-sharing}

Sharing grants and the legacy-public flag are **not** included in exported prompts (CSV/Markdown/JSON) — they're access-control state tied to this specific instance's user accounts, not portable prompt content. Re-importing an exported file creates plain private prompts with no grants restored. If you need sharing state preserved, use a full database backup/restore instead of export/import.
