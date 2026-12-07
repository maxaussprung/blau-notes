# Editor shortcuts

The full, searchable list opens as a dialog over the current page: **Keyboard shortcuts** in the sidebar,
**Settings → Help → Keyboard shortcuts & Markdown**, ⌘/Ctrl+/ from anywhere (again to close), Help → Keyboard
Shortcuts in the desktop app's menu (macOS, Linux), or a `/shortcuts` link (`src/ui/ShortcutsModal.tsx`). Its data
lives in `src/lib/shortcuts.ts`, most used first; "Block types" shows each block's Markdown and its /command side by
side. One row per outcome: every way to get a result (keys, Markdown, a gesture) is in that row, e.g. Bold shows ⌘/Ctrl+B
and `**bold**` together. Update it whenever a key handler or Markdown shortcut changes.

Highlights:

| Type or press | Result |
| --- | --- |
| `/` | block menu (filter by typing, Enter to pick) |
| `# ` `## ` `### ` | headings |
| `- ` / `* ` | bulleted list |
| `1. ` | numbered list |
| `[] ` | checkbox |
| `() ` | to-do (also `/todo`) |
| `> ` | quote |
| ```` ``` ```` | code block (⌘/Ctrl+Enter to leave); ```` ```ts ```` / ```` ```java ```` + space or Enter sets its language (html, css, js, ts, xml, java, sql). The label in the block's corner, or the block menu (⌘/Ctrl+.) → Language…, changes it |
| `---` | divider |
| ⌘/Ctrl+B · `**bold**` | bold (inline formats also on the toolbar over selected text) |
| ⌘/Ctrl+I · `*italic*` | italic |
| ⌘/Ctrl+Shift+X · `~~strike~~` | strikethrough |
| ⌘/Ctrl+E · `` `code` `` | inline code |
| ⌘/Ctrl+Shift+H · `==highlight==` | highlight |
| ⌘/Ctrl+K · `[text](url)` | link with your own text (the keys link the selection to a URL or page) |
| `[[` · `@` | link to a page |
| Tab / Shift+Tab | indent / outdent |
| Shift+Enter | line break inside a block |
| Paste Markdown or rich text | headings, lists (nested), checkboxes (`- [ ]`, always a checkbox – also with `(due …)` in the text; to-dos come from `() ` or /todo), quotes, code, dividers, images and links become blocks – from Markdown (Claude's copy button, `.md`) or HTML (Jira, Confluence, Google Docs, a selection in Claude chat or a web page; whichever kept more structure). Tables become table blocks (`tableToBlocks` in `src/lib/pasteMarkdown.ts`) |
| Shift / Cmd-click the drag handle or a block | select a range / toggle blocks (from a block you are editing: Shift selects from it to the clicked one, Cmd/Ctrl only the clicked one) → Move to… (or a new page) · Delete (phone: block menu → Select) |
| Drag a page in the sidebar tree · ⌘/Ctrl+Shift (or Alt+Shift) + arrows on it | onto another page: it becomes a sub-page; between rows: it moves there (phone: long-press, then drag). The keys move it up / down, into the page above (→) or out one level (←) |
| Drag a page from the sidebar tree onto the open page (wide screens) | a link to it is inserted between the blocks, in a block of its own – the page isn't moved |
| Drag a block by its handle onto the middle of a sub-page block (or onto a page in the sidebar) | the block moves into that page – like Move to…; the sub-page block's edges still reorder |
| Drag from the empty area around the text | select the blocks the rectangle crosses (Shift adds) – desktop/web |
| ⌘/Ctrl+C · X · V with blocks selected | copy / cut (to the Trash) / paste blocks after the selection or the focused block, in any page. The clipboard gets Markdown + HTML for other apps and the exact blocks for this one; a sub-page is pasted as a link to it, or moved when it was cut |

What each feature does in detail: [concepts.md](concepts.md).
