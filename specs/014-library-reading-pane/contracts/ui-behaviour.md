<!-- SPDX-License-Identifier: MPL-2.0 -->

# Contract: List, Pane and Keyboard Behaviour

The visual reference is [the agreed mockup](../mockup/library-reading-pane.html). This file fixes the behaviour that tests check.

## History

| Trigger | History call | Address after |
| --- | --- | --- |
| Click, tap or Enter on a prompt row | `pushState` (skipped when the address is already this prompt's) | prompt address in the current view |
| Up or Down onto a prompt row | `replaceState` | that prompt's address |
| Up or Down onto a skill row | `replaceState` | view address (skills have none) |
| Click, tap or Enter on a skill row | same-URL `pushState` for the skill view | unchanged |
| Move to Trash confirmed on the open prompt | `replaceState` | view address |
| Back bar (below `lg`) | `history.back()` when the previous entry is this page's list, else `replaceState` to the view address | view address |
| Editor, Version history, Share or Move to Trash opened from the pane | same-URL `pushState` | unchanged |

Browser Back dismisses the active overlay first. Dismissing an overlay returns to the underlying selection, including a skill summary that has no address. Without an overlay, Back and Forward apply the address to the selection.

## Keyboard

| Key | Where | Effect |
| --- | --- | --- |
| Down / Up | row link | next / previous row: focus, highlight, address, pane (pane fetch after 120 ms quiet) |
| Home / End | row link | first / last loaded row |
| Enter | prompt row | push the address only if it differs from the current one (after Up/Down it already matches), then move focus to the pane heading |
| Enter | skill row | open the skill view |
| Escape | inside the pane, no menu or dialog open | focus the open row |
| Space | row checkbox | tick for bulk actions (unchanged) |
| Letters | row link | type-ahead to the next matching title (unchanged behaviour, now on links) |
| `/`, Ctrl/Cmd+K, `?` | anywhere outside fields | unchanged |

Only one row link is in the tab order at a time (roving `tabindex`). Each selection change is announced through `#keyboard-navigation-announcer` as the item title.

## Focus and announcements

- Opening a prompt by click keeps focus on the row; by Enter, moves it to the pane heading (`tabindex="-1"`).
- Below `lg`, opening the full-screen pane moves focus to its heading; Back returns focus to the row it came from.
- The not-found and nothing-selected states have a heading; the not-found action is "Back to the library".

## Layout

| Width | Filters | List | Pane |
| --- | --- | --- | --- |
| ≥ 1280 px | sidebar | 400 px column, own scroll | rest, own scroll, content capped at 760 px and centred |
| 1024 to 1279 px | toolbar above the list | 380 px column, own scroll | rest, own scroll |
| < 1024 px | Filters sheet | full width, window scroll | full screen when a prompt is open; shell header hidden; Back bar; Copy pinned at the bottom |

No horizontal scroll at 390 px in any state. Touch targets at least 44 × 44 px below `lg`.

## List

- Selection survives filter changes, search, Load More and page-size changes. After any render, the row matching the selection gets `aria-current="true"`; if none matches, no row does and the pane is unchanged.
- The open row: tinted fill and a 1 px outline. A ticked row: filled checkbox only. While any row is ticked, the bulk toolbar replaces the list header.
- In search results with a content match, the row shows the existing match snippet as a third line (search context, not the body; allowed by FR-002).
- While any row is ticked, the bulk actions toolbar replaces the list column header (count, Delete selected, Tag selected, Clear selection) and the header returns when nothing is ticked.

## Pane

- Header stays pinned while the content scrolls: favourite toggle, Copy, "…" menu.
- Placeholder panel only when the content has placeholders. One field per distinct token, 16 px text, labels are the token labels. Fields reset on selection change.
- Text preview: open tokens highlighted amber and show the token; filled tokens highlighted blue and show the value. Copy produces exactly the preview text without highlighting.
