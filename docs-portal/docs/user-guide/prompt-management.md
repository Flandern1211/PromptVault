---
title: Managing Prompts
sidebar_position: 1
---

# Managing Prompts

The main PromptVault page is a list of your prompts and skills beside a reading pane: scan the titles on the left, select one, and read it in full on the right, without opening a dialog.

## Finding Your Way Around {#finding-your-way-around}

Every page of the signed-in application shows the same top bar, so navigation is always in the same place.

- **Views.** **Library**, **Favorites**, **Shared with me** and **Skills** sit side by side in the bar. Each view has its own address (`/favorites`, `/shared` and `/skills`; the Library is the home page), so you can bookmark it, open it in a new tab, or reload the page and stay where you are. The Library lists prompts and skills together; the other three views show a part of it.
- **New.** The blue button opens a menu to create a prompt or import a [skill](./skills.md).
- **Settings.** This menu holds **Organize** ([**Categories**](./categories.md) and [**Tags**](./tags.md)), [**Import/Export**](./import-export.md), [**Backups**](./backups.md), **Profile**, **Admin** (administrators only) and **Documentation**.
- **Account.** This menu holds the language choice, **Profile** and **Log out**. When authentication is disabled, **Shared with me**, **Profile** and **Log out** are not shown, and the menu only offers the language.
- **Small screens.** The **Menu** button opens a drawer with the same items. The search and filter controls move into a **Filters** panel at the top of the list. Between 1024 and 1279 pixels wide they sit in a toolbar above the list instead.

## Reading a Prompt {#reading-a-prompt}

Each row shows the title, a star if the item is a favorite, the date of the last change, the category and up to three tags. Select a row to open the prompt in the reading pane, with its full text, category, tags, version, last update and owner.

- **Copy** copies the prompt. If it contains [placeholders](./placeholders.md), fill them in above the text first.
- **Raw** and **Rendered** above the text switch between the text as written and its Markdown formatting: headings, lists, code blocks and tables. Raw is the default, and the browser remembers your choice. Placeholders stay highlighted in both, and **Copy** always copies the raw text.
- The **…** menu holds **Edit**, **Copy with version label**, **History**, **Share** and **Move to Trash**. You only see the actions your access allows.
- The checkbox on a row selects it for bulk actions. It does not change what the pane shows.

Skills appear in the same list with a **Skill** marker. Selecting one opens the [skill](./skills.md) in the reading pane, like a prompt, with **Copy SKILL.md** as its main action.

## Linking to a Prompt {#linking-to-a-prompt}

Every prompt has its own address, such as `/prompts/42`. Bookmark it, reload it, or send it to someone who has access; the browser's **Back** and **Forward** buttons move between the prompts you opened. A prompt opened from **Favorites** or **Shared with me** keeps that view in its address. Skills have addresses too, such as `/skills/12` in the **Skills** view.

If you open the address of a prompt that was deleted or that you cannot access, the pane says the prompt isn't available. When you are signed out, you are asked to sign in first and then returned to the prompt.

## Using the Keyboard {#using-the-keyboard}

| Key | In the list or the reading pane |
| --- | --- |
| **↑** / **↓** | Move to the previous or next row; the pane follows |
| **Home** / **End** | Move to the first or last loaded row |
| **Enter** | Move into the pane |
| **Esc** | Return from the pane to the selected row |
| Letters | Jump to the next title starting with those letters |

## On a Phone {#on-a-phone}

Below 1024 pixels wide, the list fills the screen and a prompt opens full screen, with **Copy** at the bottom. The **Back** control at the top, or the browser's Back button, returns to the list where you left it. Swipe a row left to move it to Trash (after confirmation) or right to edit it.

## Creating a Prompt {#creating-a-prompt}

Creating a prompt requires a title and content. Category, tags, and the change note are optional. The first save creates version #1 in the [version history](./versioning.md).

## Editing a Prompt {#editing-a-prompt}

Each edit saves the next numbered version automatically. Use **What did you change? (optional)** to add a note for the history.

## Deleting a Prompt {#deleting-a-prompt}

Moving a prompt or skill to Trash hides it from active views and preserves its history, files, and sharing grants. Use **Undo** after moving it, or open **Settings → Trash** to restore it.

Trash entries are eligible for automatic deletion after 30 days. **Delete permanently** removes the item, its stored versions, files, and sharing grants immediately after confirmation. Owners can manage their own entries, administrators can manage all entries, and all callers can manage Trash when authentication is disabled.

## Favoriting {#favoriting}

Use the star in the reading pane to mark a prompt as a favorite; favorites show a star in the list. Open **Favorites** in the top bar to see just the prompts you use most. Only the prompt's owner can toggle its favorite status — favoriting is a personal marker, not a shared one. The owner of a skill uses the same star in the reading pane.

## Filtering and Browsing {#filtering-and-browsing}

Within any view, the list can be filtered by [category](./categories.md), by [tag](./tags.md), or by [search](./search.md) query, and results are paginated — see [Pagination](./pagination.md) for how "Load More" works on large libraries. Filtering does not close the prompt you are reading.
