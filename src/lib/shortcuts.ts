/**
 * Keyboard shortcuts & Markdown reference – the single list shown in the shortcuts dialog (src/ui/ShortcutsModal.tsx;
 * sidebar, Settings → Help, ⌘/Ctrl+/, Help → Keyboard Shortcuts in the desktop app's menu on macOS / Linux, or the /shortcuts link).
 *
 * When you add or change a key handler or a Markdown shortcut, update this list too. The handlers live in
 * src/editor/{BlockRow,PageEditor,TableBlock,LinkPicker,SelectionToolbar.web}.tsx, src/lib/inlineFormat.ts (formatForKey),
 * src/editor/editor.ts (SHORTCUTS, BLOCK_OPTIONS),
 * app/_layout.tsx + src/lib/globalKeys.ts (global keys, phone drawer), src/ui/{Sidebar,DueDate,primitives}.tsx (page tree, space menu,
 * calendar, radio groups, Space on custom controls) and src-tauri/src/lib.rs (menu accelerators;
 * no menu on Windows, so the page handles those keys there).
 */
import { Platform } from 'react-native';
import { isDesktopApp } from './openUrl';

/**
 * A key name. `Mod` is ⌘ on Apple platforms and Ctrl elsewhere; `Shift`/`Alt` are drawn as ⇧/⌥ there.
 * Anything else is shown as written (`Enter`, `Tab`, `Esc`, `↑`, `K`, …).
 */
export type Key = string;
/**
 * Keys pressed together, optionally only on Apple (`apple`) or other (`other`) platforms, and only in the
 * desktop app (`desktop`) or everywhere else (`web`: browsers, where e.g. ⌘N / Ctrl+N belong to the browser).
 */
export type Combo = { keys: Key[]; only?: 'apple' | 'other'; app?: 'desktop' | 'web' };

/**
 * One row per outcome: every way to get the result sits in the same row – keys, Markdown, a gesture – shown side by
 * side with "or" between them (e.g. Bold: ⌘B or **bold** or __bold__). Don't add a second row for the same result.
 */
export type Shortcut = {
  /** Alternative key combos ("or"). */
  keys?: Combo[];
  /** Alternative things to type (Markdown, `/command`, …), shown in mono. */
  type?: string[];
  /** A gesture or action that isn't a key or text (e.g. "Shift-click the drag handle"). */
  action?: string;
  /** What it does: the outcome, in plain words. */
  does: string;
  /** Extra detail: where it works, conditions. */
  note?: string;
};

export type ShortcutGroup = { id: string; title: string; intro?: string; items: Shortcut[] };

const k = (...keys: Key[]): Combo => ({ keys });

/**
 * New page: ⌘N / Ctrl+N in the desktop app (menu accelerator; on Windows, which has no menu, the page's key handler). Browsers reserve those (new window), so the web
 * app uses ⌘⌥N on Apple (plain ⌥N types a dead-key ˜ there) and Alt+N elsewhere (Ctrl+Alt would be AltGr).
 * Handled in src/lib/globalKeys.ts (web, Windows desktop app) and src-tauri/src/lib.rs (desktop app on macOS / Linux).
 */
export const NEW_PAGE_KEYS: Combo[] = [
  { keys: ['Mod', 'N'], app: 'desktop' },
  { keys: ['Mod', 'Alt', 'N'], only: 'apple', app: 'web' },
  { keys: ['Alt', 'N'], only: 'other', app: 'web' },
];

/** Most used first: writing, formatting, block types and links, then the rest of the app, rarer things last. */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'writing',
    title: 'Writing & blocks',
    items: [
      { keys: [k('Enter')], does: 'New block below', note: 'Lists, checkboxes and to-dos continue; on an empty item it ends the list (or outdents).' },
      { keys: [k('Shift', 'Enter')], does: 'Line break inside the block' },
      { keys: [k('Tab'), k('Shift', 'Tab')], does: 'Indent / outdent the block', note: 'At most one level deeper than the block above.' },
      {
        keys: [k('Backspace')],
        does: 'At the start of a block: turn it into text, outdent, then merge with the block above',
      },
      { keys: [k('↑'), k('↓')], does: 'Previous / next block', note: 'With the caret at the start / end of the text.' },
      {
        keys: [k('Mod', '.'), k('ContextMenu'), k('Shift', 'F10')],
        does: 'Block menu: turn into, move, indent, due date, link, delete…',
        note: 'For the block you are editing, the focused block or the selected blocks. ↑ ↓ / Home / End to choose, Enter or Space to pick, Esc to close.',
      },
      { keys: [k('Mod', 'Shift', '↑'), k('Mod', 'Shift', '↓'), k('Alt', 'Shift', '↑'), k('Alt', 'Shift', '↓')], does: 'Move the block (or the selected blocks) up / down', note: 'Blocks indented under it move along.' },
      { keys: [k('Space'), k('Enter')], does: 'On a focused checkbox or to-do circle: check / uncheck' },
      { keys: [k('Esc')], does: 'Stop editing and select the block' },
      { keys: [k('Enter')], does: 'In the page title: go to the first block' },
      { keys: [k('Tab'), k('Shift', 'Tab')], does: 'Not editing: next / previous block', note: 'Enter starts editing it; on a divider or image Enter selects it.' },
      { keys: [k('Tab'), k('Shift', 'Tab')], does: 'Code block: indent / outdent the selected lines' },
      { keys: [k('Mod', 'Enter')], does: 'Code block: leave it (new block below)', note: 'Enter adds a line inside the code block.' },
    ],
  },
  {
    id: 'inline',
    title: 'Inline formatting',
    intro:
      'Select text and press the keys, or type the Markdown around it. Shown formatted when you leave the block; the ' +
      'Markdown stays editable. Selected text also gets a toolbar with these formats (phone: the buttons above the ' +
      'keyboard). The keys and buttons turn a format on, or off when the selection already has it. Links: see Links.',
    items: [
      { keys: [k('Mod', 'B')], type: ['**bold**', '__bold__'], does: 'Bold' },
      { keys: [k('Mod', 'I')], type: ['*italic*', '_italic_'], does: 'Italic' },
      { keys: [k('Mod', 'Shift', 'X')], type: ['~~strike~~'], does: 'Strikethrough' },
      { keys: [k('Mod', 'E')], type: ['`code`'], does: 'Inline code' },
      { keys: [k('Mod', 'Shift', 'H')], type: ['==highlight=='], does: 'Highlight', note: 'Yellow background.' },
      {
        action: 'Paste Markdown or rich text',
        does: 'Becomes blocks: headings, lists, checkboxes, quotes, code, dividers, images, links and tables',
        note: 'From Markdown, Claude, Jira, Confluence, Google Docs or a web page.',
      },
      { keys: [k('Esc')], does: 'Close the format toolbar', note: 'Press again to stop editing.' },
      { type: ['\\*'], does: 'A literal * (backslash escapes any Markdown character)' },
    ],
  },
  {
    id: 'blocks',
    title: 'Block types',
    intro:
      'At the start of an empty or plain text block, type the Markdown (␣ is a space) or / and the name – Enter picks the highlighted one.',
    items: [
      { type: ['/'], does: 'Block menu: type to filter, ↑ ↓ to choose, Enter or Tab to pick, Esc to cancel' },
      { type: ['# ', '/h1'], does: 'Heading 1 (large heading)' },
      { type: ['## ', '/h2'], does: 'Heading 2' },
      { type: ['### ', '/h3'], does: 'Heading 3' },
      { type: ['- ', '* ', '+ ', '/bullet'], does: 'Bulleted list' },
      { type: ['1. ', '1) ', '/numbered'], does: 'Numbered list' },
      { type: ['() ', '/todo'], does: 'To-do (also listed in To-dos, can have a due date)' },
      { type: ['[] ', '[ ] ', '/checkbox'], does: 'Checkbox (stays on this page)' },
      { type: ['[x] '], does: 'Checked checkbox' },
      { type: ['/page'], does: 'Sub-page inside this page' },
      { type: ['> ', '/quote'], does: 'Quote' },
      {
        type: ['```', '```ts ', '/code'],
        does: 'Code block (```ts, ```sql … sets its language)',
        note: 'The language label in the block’s top-right corner (or the block menu → Language…) picks one of HTML, CSS, JavaScript, TypeScript, XML, Java, SQL.',
      },
      { type: ['/table'], does: 'Table (3×3 with a header row)' },
      { type: ['/image'], does: 'Upload an image' },
      { type: ['---', '/divider'], does: 'Divider' },
      { type: ['/text'], does: 'Plain text' },
    ],
  },
  {
    id: 'links',
    title: 'Links',
    items: [
      {
        keys: [k('Mod', 'K')],
        type: ['[text](https://…)'],
        action: 'Paste a URL over selected text',
        does: 'Link with your own text',
        note: 'The keys link the selected text or insert a link: paste a URL or search pages. Not in code blocks. Phone: the link button in the toolbar.',
      },
      { type: ['[[', '@'], does: 'Link to a page: pick with ↑ ↓ and Enter or Tab, Esc to dismiss', note: '“New page …”: with [[ creates a sub-page and links it; with @ just creates the page (alone on a line, this block becomes it).' },
      { type: ['https://…', 'www.…', '<https://…>'], does: 'Link showing the address', note: 'A typed address becomes a link, the text stays as it is.' },
      {
        keys: [k('Mod', 'Enter'), k('Enter'), k('Space')],
        does: 'Open a link',
        note: 'While editing: ⌘/Ctrl+Enter opens the link the caret is in (in a table cell it adds a row below). On a focused link: Enter or Space.',
      },
    ],
  },
  {
    id: 'general',
    title: 'General',
    items: [
      { keys: [k('Mod', 'Z')], does: 'Undo', note: 'One history for all blocks, tables and the page title.' },
      { keys: [k('Mod', 'Shift', 'Z'), { keys: ['Ctrl', 'Y'], only: 'other' }], does: 'Redo' },
      {
        keys: NEW_PAGE_KEYS,
        does: 'New page',
        note: isDesktopApp
          ? 'A sub-page of the open page (or of the space).'
          : 'A sub-page of the open page (or of the space). The browser keeps ⌘N / Ctrl+N for a new window; the desktop app uses them.',
      },
      { keys: [k('Esc')], does: 'Close a menu, picker or dialog' },
      { keys: [k('Mod', '/')], does: 'Show or hide this list of shortcuts' },
      { keys: [k('Mod', ',')], does: 'Open Settings' },
      { keys: [k('Mod', 'Shift', 'I')], does: 'Show or hide the feedback form' },
    ],
  },
  {
    id: 'app',
    title: 'Moving around the app',
    intro: 'Tab / Shift+Tab move between controls; a group of options (a list, radio buttons, a calendar) is one Tab stop.',
    items: [
      { keys: [k('Enter'), k('Space')], does: 'Press the focused button, checkbox, radio button or switch' },
      { keys: [k('↑'), k('↓')], does: 'Sidebar pages: previous / next page' },
      { keys: [k('Enter'), k('Space')], does: 'Sidebar pages: open the page' },
      { keys: [k('→')], does: 'Sidebar pages: unfold, then go to the first sub-page' },
      { keys: [k('←')], does: 'Sidebar pages: fold, then go to the parent page' },
      { keys: [k('Home'), k('End')], does: 'Sidebar pages: first / last page' },
      {
        keys: [
          k('Mod', 'Shift', '↑'), k('Mod', 'Shift', '↓'), k('Mod', 'Shift', '→'), k('Mod', 'Shift', '←'),
          k('Alt', 'Shift', '↑'), k('Alt', 'Shift', '↓'), k('Alt', 'Shift', '→'), k('Alt', 'Shift', '←'),
        ],
        action: 'Drag the page (phone: long-press, then drag)',
        does: 'Sidebar pages: move the page – up / down, into the page above / out one level',
        note: 'Dragged onto another page it becomes its last sub-page; between two rows it moves there. Esc cancels a drag.',
      },
      { keys: [k('Esc')], does: 'Phone: close the sidebar', note: 'While it is open, Tab stays inside it.' },
      { keys: [k('Esc')], does: 'Close the space menu', note: 'Focus goes back to the space switcher.' },
      { keys: [k('←'), k('→'), k('↑'), k('↓')], does: 'Radio buttons: choose the previous / next option', note: 'Feedback type, space colour.' },
      { keys: [k('Home'), k('End')], does: 'Radio buttons: choose the first / last option' },
    ],
  },
  {
    id: 'selection',
    title: 'Selecting blocks',
    intro: 'Desktop and web. On a phone: block menu → Select.',
    items: [
      { keys: [k('Esc')], does: 'While typing: select the block you are editing' },
      { action: 'Shift-click', does: 'Select a range of blocks', note: 'On the drag handle or the block.' },
      { action: '⌘/Ctrl-click', does: 'Add or remove a block from the selection', note: 'On the drag handle or the block.' },
      { action: 'Drag from empty space', does: 'Select the blocks the rectangle crosses', note: 'Hold Shift to add to the selection.' },
      { keys: [k('↑'), k('↓')], does: 'Select the previous / next block' },
      { keys: [k('Shift', '↑'), k('Shift', '↓')], does: 'Extend the selection' },
      { keys: [k('Mod', 'C'), k('Mod', 'X')], does: 'Copy / cut the blocks', note: 'Cut moves them to the Trash; other apps get Markdown and HTML.' },
      { keys: [k('Mod', 'V')], does: 'Paste blocks after the selection', note: 'Also into another page.' },
      { keys: [k('Backspace'), k('Delete')], does: 'Move the selected blocks to the Trash', note: 'The next block is selected.' },
      { keys: [k('Mod', '.')], does: 'Menu for the selected blocks', note: 'Move up / down, indent, turn into, Move to…, delete.' },
      { keys: [k('Enter')], does: 'Edit the selected block', note: 'A sub-page opens; a divider or image stays selected.' },
      { keys: [k('Esc')], does: 'Clear the selection' },
      { keys: [k('Tab'), k('Shift', 'Tab')], does: 'Leave the selection: next / previous block or control' },
      { keys: [k('Alt', '←'), k('Alt', '→')], does: 'Selected image: narrower / wider', note: 'Steps of 10%. Also block menu → Image size.' },
    ],
  },
  {
    id: 'tables',
    title: 'Tables',
    intro: 'Insert with /table. Desktop: hover for ＋ row / column; phone: long-press a cell or the three dots in the toolbar.',
    items: [
      { keys: [k('Tab'), k('Shift', 'Tab')], does: 'Next / previous cell', note: 'Tab in the last cell adds a row.' },
      { keys: [k('Enter')], does: 'Cell below', note: 'From the last row: the block below.' },
      { keys: [k('Shift', 'Enter')], does: 'Line break inside the cell' },
      { keys: [k('↑'), k('↓'), k('←'), k('→')], does: 'Move between cells', note: 'With the caret at the edge of the text.' },
      { keys: [k('Mod', '.')], does: 'Table menu: add / delete row or column, header row, link' },
      {
        keys: [k('Mod', 'Alt', '↑'), k('Mod', 'Alt', '↓'), k('Mod', 'Shift', 'Enter'), k('Mod', 'Enter')],
        does: 'Add a row above / below',
        note: 'Windows / Linux: use Ctrl+Shift+Enter / Ctrl+Enter when Ctrl+Alt+arrows is taken by the system (AltGr layouts, screen rotation).',
      },
      {
        keys: [k('Mod', 'Alt', '←'), k('Mod', 'Alt', '→'), k('Alt', 'Shift', 'Enter'), k('Alt', 'Enter')],
        does: 'Add a column to the left / right',
        note: 'Alt+Shift+Enter / Alt+Enter: the alternative to Ctrl+Alt+← / → on Windows / Linux.',
      },
      { action: 'As in blocks', does: 'Inline formatting in a cell', note: 'The same keys, Markdown and toolbar – see Inline formatting.' },
      { keys: [k('Mod', 'K')], does: 'Link the selected text in a cell', note: 'Also table menu → Link… (phone: the link button in the toolbar).' },
      { type: ['[[', '@'], does: 'In a cell: link to a page', note: 'Same picker as in blocks: ↑ ↓, Enter or Tab, Esc. “New page …” creates a sub-page below the table – linked with [[, just the page with @.' },
      { keys: [k('Esc')], does: 'Stop editing and select the table' },
    ],
  },
  {
    id: 'calendar',
    title: 'Due date calendar',
    items: [
      { keys: [k('←'), k('→')], does: 'Previous / next day' },
      { keys: [k('↑'), k('↓')], does: 'Previous / next week' },
      { keys: [k('PageUp'), k('PageDown')], does: 'Previous / next month' },
      { keys: [k('Shift', 'PageUp'), k('Shift', 'PageDown')], does: 'Previous / next year' },
      { keys: [k('Home'), k('End')], does: 'Start (Monday) / end (Sunday) of the week' },
      { keys: [k('Enter'), k('Space')], does: 'Set the focused day as due date' },
      { keys: [k('Esc')], does: 'Close without changing the date' },
    ],
  },
];

/** macOS, iOS and iPadOS show ⌘ ⇧ ⌥; everything else Ctrl, Shift, Alt. */
export const isApple =
  Platform.OS === 'ios' ||
  (Platform.OS === 'web' && typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent));

const APPLE: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' };
const OTHER: Record<string, string> = { Mod: 'Ctrl' };

/** How a key is labelled on this platform. */
export function keyLabel(key: Key, apple = isApple): string {
  return (apple ? APPLE : OTHER)[key] ?? key;
}

/** Combos that apply on this platform (and in the desktop app or not). */
export function combosFor(s: Shortcut, apple = isApple, desktop = isDesktopApp): Combo[] {
  return (s.keys ?? []).filter(
    (c) => (!c.only || c.only === (apple ? 'apple' : 'other')) && (!c.app || c.app === (desktop ? 'desktop' : 'web')),
  );
}

/** e.g. "⌘⇧I" on Apple, "Ctrl+Shift+I" elsewhere – for inline hints and tooltips. */
export function comboText(keys: Key[], apple = isApple): string {
  return keys.map((x) => keyLabel(x, apple)).join(apple ? '' : '+');
}

/** Groups (and their items) matching a search query; a group title match keeps the whole group. */
export function filterShortcuts(query: string, apple = isApple): ShortcutGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return SHORTCUT_GROUPS;
  const hay = (s: Shortcut) =>
    [
      s.does,
      s.note ?? '',
      s.action ?? '',
      ...(s.type ?? []),
      ...combosFor(s, apple).flatMap((c) => [c.keys.join(' '), c.keys.map((x) => keyLabel(x, apple)).join(' '), comboText(c.keys, apple)]),
    ]
      .join(' ')
      .toLowerCase();
  const out: ShortcutGroup[] = [];
  for (const g of SHORTCUT_GROUPS) {
    const title = g.title.toLowerCase();
    const items = g.items.filter((s) => words.every((w) => title.includes(w) || hay(s).includes(w)));
    if (items.length) out.push({ ...g, items });
  }
  return out;
}
