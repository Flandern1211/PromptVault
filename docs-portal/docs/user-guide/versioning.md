---
title: Prompt Versioning
sidebar_position: 1
---

# Prompt Versioning

PromptVault keeps a history of each prompt so you can see how it changed and restore an earlier version.

## Automatic Versioning {#automatic-versioning}

Every save takes a snapshot of the prompt and assigns the next history number, starting at #1. Each version records the date, author, and change note.

Enter a note in **What did you change? (optional)** to explain your changes. A blank note gets a default: “Created” on the first save or “Edited” on later saves.

Open **Advanced** to set a semantic version label such as `1.0.0`. Existing labels appear here when you edit a prompt. Saving a lower label shows a warning.

In the reading pane’s **⋯** menu, **Copy with version label** copies the prompt with its semantic version label. Set a label in **Advanced** to use this action. If the prompt starts with frontmatter that has `name` and `description`, as a `SKILL.md` does, the label is written there as `metadata.version`. Otherwise it is added as a comment on the last line.

## Viewing Version History {#viewing-version-history}

Open a prompt and choose **History** in the reading pane, or press `Alt+Shift+H`. The timeline shows the newest snapshots first, with their version number, date, time, author, and change note. Use **Load older versions** to browse the next 20. Snapshot IDs are available under **Version details**.

Select a version and copy the browser address to link directly to it. Anyone with read access to the prompt can open its history.

## Comparing Versions {#comparing-versions}

Selecting a snapshot shows its changes from the previous snapshot, when available. An older snapshot without a predecessor is compared with the current version. The comparison uses `−` and `+` to distinguish old and new values and emphasizes the changed characters in text fields.

## Restoring a Previous Version {#reverting-to-a-previous-version}

With edit access, select an older version and choose **Restore this version** below the diff. The confirmation shows the version number and the date it was saved. Confirm to create a new snapshot from that version and select it in the timeline.

## Why This Matters {#why-this-matters}

If you're iterating on a prompt and a new variant performs worse, you can always get back to what worked without having to remember or manually re-type the previous wording.
