---
title: Categories
sidebar_position: 2
---

# Categories

Categories give each prompt a single top-level grouping — useful for broad buckets like "Writing" or "Code Review" — managed from **Settings**, then **Organize**, then **Categories**.

## Creating and Editing {#creating-and-editing}

A category has a name, an optional description and an optional color (for quick visual identification in the grid). Names must be unique; renaming a category is just an edit, not a new category. To add or change a description, choose **Details** on the category's row.

## Assigning a Category to a Prompt {#assigning-a-category-to-a-prompt}

A prompt has at most one category, set when creating or editing it. Assigning an existing category name reuses it; typing a name that doesn't exist yet creates it on the spot.

## Filtering by Category {#filtering-by-category}

The main prompt grid can be filtered to a single category at a time, narrowing the view to just that group's prompts.

## Deleting, Merging, and Cleanup {#deleting-merging-and-cleanup}

Deleting a category that's still assigned to prompts asks for confirmation first, since doing so removes the category from every prompt that had it. Categories can also be **merged** — select one or more and choose **Merge into…** to fold them into a single target category, reassigning every affected prompt. Merges and deletes can be undone with **Undo** immediately afterward if you change your mind.

Under **Health and tools**, **Health** lists categories no prompt uses and prompts with no category, and lets you pick a category for each prompt in place. **Import and export** downloads your categories as JSON or imports a file you exported earlier.
