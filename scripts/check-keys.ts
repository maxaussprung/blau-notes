/**
 * Checks Enter / Shift+Enter in block text fields (src/editor/keys.ts), the app-wide keys (src/lib/globalKeys.ts) and
 * the shortcuts list (src/lib/shortcuts.ts): `npm run test:keys` (runs through scripts/model-test's loader, which stubs
 * react-native).
 */
import { enterAction, forwardChange, splitOnInput, textChange } from '../src/editor/keys.ts';
import { globalKeyAction } from '../src/lib/globalKeys.ts';
import { combosFor, comboText, filterShortcuts, SHORTCUT_GROUPS } from '../src/lib/shortcuts.ts';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};

// ---------- enterAction: per block type ----------
const TEXT_TYPES = ['text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'task', 'quote'] as const;
for (const t of TEXT_TYPES) {
  eq(`${t}: Enter splits`, enterAction(t, {}), 'split');
  eq(`${t}: Shift+Enter is a line break in the block`, enterAction(t, { shift: true }), 'newline');
  eq(`${t}: ⌘/Ctrl+Enter opens the link`, enterAction(t, { mod: true }), 'openLink');
  eq(`${t}: ⌘/Ctrl+Shift+Enter is not a line break`, enterAction(t, { mod: true, shift: true }), 'split');
  eq(`${t}: Alt+Enter splits`, enterAction(t, { alt: true }), 'split');
}
eq('code: Enter is a new line', enterAction('code', {}), 'newline');
eq('code: Shift+Enter is a new line', enterAction('code', { shift: true }), 'newline');
eq('code: ⌘/Ctrl+Enter leaves the block', enterAction('code', { mod: true }), 'leaveCode');

// ---------- textChange ----------
eq('typing at the end', textChange('abc', 'abcd'), { before: 'abc', inserted: 'd', after: '' });
eq('typing in the middle', textChange('abc', 'abXc'), { before: 'ab', inserted: 'X', after: 'c' });
eq('replacing a selection', textChange('hello world', 'hello there', 6), { before: 'hello ', inserted: 'there', after: '' });
eq('deleting', textChange('abc', 'ac', 1), { before: 'a', inserted: '', after: 'c' });
// "a\nb" → "a\n\nb" is ambiguous: the new break went before or after the existing one. Only the caret tells.
eq('break next to a break, no caret', textChange('a\nb', 'a\n\nb'), { before: 'a', inserted: '\n', after: '\nb' });
eq('break before a break, caret 2', textChange('a\nb', 'a\n\nb', 2), { before: 'a', inserted: '\n', after: '\nb' });
eq('break after a break, caret 3', textChange('a\nb', 'a\n\nb', 3), { before: 'a\n', inserted: '\n', after: 'b' });
eq('implausible caret is ignored', textChange('abc', 'abcd', 1), { before: 'abc', inserted: 'd', after: '' });

// ---------- splitOnInput ----------
eq('typing: no split', splitOnInput('ab', 'abc'), null);
eq('Enter at the end splits', splitOnInput('ab', 'ab\n', { caret: 3 }), ['ab', '']);
eq('Enter in the middle splits at the caret', splitOnInput('abcd', 'ab\ncd', { caret: 3 }), ['ab', 'cd']);
eq('Enter at the start', splitOnInput('ab', '\nab', { caret: 1 }), ['', 'ab']);
eq('Enter over a selection', splitOnInput('abXYcd', 'ab\ncd', { caret: 3 }), ['ab', 'cd']);
eq('Shift+Enter: the break stays in the block', splitOnInput('abcd', 'ab\ncd', { caret: 3, soft: true }), null);
// The bug: once a block held a soft line break, the next keystroke split it at that break.
eq('typing after a soft break keeps it', splitOnInput('ab\n', 'ab\nc', { caret: 4 }), null);
eq('typing before a soft break keeps it', splitOnInput('ab\ncd', 'abX\ncd', { caret: 3 }), null);
eq('deleting in a block with a soft break', splitOnInput('ab\ncd', 'ab\nc', { caret: 4 }), null);
eq('Enter after a soft break splits only there', splitOnInput('ab\ncd', 'ab\ncd\n', { caret: 6 }), ['ab\ncd', '']);
eq('Enter before a soft break splits only there', splitOnInput('ab\ncd', 'a\nb\ncd', { caret: 2 }), ['a', 'b\ncd']);
eq('Enter right before a soft break', splitOnInput('a\nb', 'a\n\nb', { caret: 2 }), ['a', '\nb']);
eq('Enter right after a soft break', splitOnInput('a\nb', 'a\n\nb', { caret: 3 }), ['a\n', 'b']);
eq('two Shift+Enters in a row', splitOnInput('a\n', 'a\n\n', { caret: 3, soft: true }), null);
eq('multi-line paste splits at its own breaks', splitOnInput('x\ny', 'x\nA\nB\nCy', { caret: 9 }), ['x\nA', 'B', 'Cy']);
eq('a paste is never soft', splitOnInput('ab', 'aX\nYb', { caret: 4, soft: true }), ['aX', 'Yb']);
eq('no caret (native): plain diff', splitOnInput('ab', 'a\nb'), ['a', 'b']);

// ---------- globalKeyAction: browser, desktop app with menu (macOS, Linux), without (Windows) ----------
const press = (key: string, mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = {}, code = '') => ({
  key,
  code: code || (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : ''),
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});
const WEB_MAC = { apple: true, desktop: false, nativeMenu: false };
const WEB_WIN = { apple: false, desktop: false, nativeMenu: false };
const MAC_APP = { apple: true, desktop: true, nativeMenu: true };
const LINUX_APP = { apple: false, desktop: true, nativeMenu: true };
const WIN_APP = { apple: false, desktop: true, nativeMenu: false };
for (const [name, env, mod] of [['web mac', WEB_MAC, { meta: true }], ['web win', WEB_WIN, { ctrl: true }], ['win app', WIN_APP, { ctrl: true }]] as const) {
  eq(`${name}: Mod+/ toggles shortcuts`, globalKeyAction(press('/', mod), env), 'shortcuts');
  eq(`${name}: Mod+, opens Settings`, globalKeyAction(press(',', mod), env), 'settings');
  eq(`${name}: Mod+Shift+I toggles feedback`, globalKeyAction(press('I', { ...mod, shift: true }), env), 'feedback');
}
eq('web mac: ⌘⇧I reported lowercase still toggles feedback', globalKeyAction(press('i', { meta: true, shift: true }), WEB_MAC), 'feedback');
eq('web win: Ctrl+Alt+Shift+I is not feedback', globalKeyAction(press('I', { ctrl: true, alt: true, shift: true }), WEB_WIN), null);
eq('web win: Shift+I alone types I', globalKeyAction(press('I', { shift: true }), WEB_WIN), null);
eq('web mac: ⌘⌥N (reported as Dead) is new page', globalKeyAction(press('Dead', { meta: true, alt: true }, 'KeyN'), WEB_MAC), 'new-page');
eq('web mac: ⌘N stays the browser’s', globalKeyAction(press('n', { meta: true }), WEB_MAC), null);
eq('web win: Alt+N is new page', globalKeyAction(press('n', { alt: true }), WEB_WIN), 'new-page');
eq('web win: Ctrl+N stays the browser’s', globalKeyAction(press('n', { ctrl: true }), WEB_WIN), null);
eq('web win: AltGr+N (Ctrl+Alt) types ń', globalKeyAction(press('ń', { ctrl: true, alt: true }, 'KeyN'), WEB_WIN), null);
eq('win app: Ctrl+N is new page', globalKeyAction(press('n', { ctrl: true }), WIN_APP), 'new-page');
eq('win app: AltGr+N (Ctrl+Alt) types ń', globalKeyAction(press('ń', { ctrl: true, alt: true }, 'KeyN'), WIN_APP), null);
eq('win app: Alt+N is not new page', globalKeyAction(press('n', { alt: true }), WIN_APP), null);
eq('win app: Ctrl+Shift+N is not new page', globalKeyAction(press('N', { ctrl: true, shift: true }), WIN_APP), null);
eq('win app: Ctrl+Z is not a global key (the editor’s undo)', globalKeyAction(press('z', { ctrl: true }), WIN_APP), null);
// With the native menu its accelerators act: the page must not act a second time.
for (const [name, env, mod] of [['mac app', MAC_APP, { meta: true }], ['linux app', LINUX_APP, { ctrl: true }]] as const) {
  eq(`${name}: Mod+N is the menu’s`, globalKeyAction(press('n', mod), env), null);
  eq(`${name}: Mod+/ is the menu’s`, globalKeyAction(press('/', mod), env), null);
  eq(`${name}: Mod+, is the menu’s`, globalKeyAction(press(',', mod), env), null);
  eq(`${name}: Mod+Shift+I is the menu’s (the dialog toggles, so only one may act)`, globalKeyAction(press('I', { ...mod, shift: true }), env), null);
}

// ---------- forwardChange: keys typed into the old field while focus moves to the new block (phone) ----------
// Return at the end of "Baseline": the new block is empty, the caret at 0. The old field keeps reporting
// its whole text, so each change must forward only what is new (not "S", "Se", "Sec" again and again).
{
  let native = 'Baseline', target = '', at = 0;
  for (const v of ['BaselineS', 'BaselineSe', 'BaselineSec', 'BaselineSeco']) {
    const r = forwardChange([native, 'Baseline'], v, target, at)!;
    native = v; target = r.text; at = r.at;
  }
  eq('forward: typing after Return lands once, in order', [target, at], ['Seco', 4]);
}
// Return in the middle of "abcdef": the old block keeps "abc", the new one is "def" with the caret at 0.
// Our "abc" may or may not have reached the old field before the next key.
eq('forward: split in the middle, old field still shows everything', forwardChange(['abcdef', 'abc'], 'abcdefX', 'def', 0), { text: 'Xdef', at: 1 });
eq('forward: split in the middle, old field already shows the first part', forwardChange(['abcdef', 'abc'], 'abcX', 'def', 0), { text: 'Xdef', at: 1 });
eq('forward: the same letter twice', forwardChange(['abcX', 'abc'], 'abcXX', 'Xdef', 1), { text: 'XXdef', at: 2 });
eq('forward: next key after our text reached the field', forwardChange(['abcX', 'abc'], 'abcY', 'Xdef', 1), { text: 'XYdef', at: 2 });
eq('forward: Backspace removes the forwarded letter', forwardChange(['abcXY', 'abc'], 'abcX', 'XYdef', 2), { text: 'Xdef', at: 1 });
eq('forward: Backspace with nothing forwarded yet stays out of the new block', forwardChange(['abc', 'abc'], 'ab', 'def', 0), { text: 'def', at: 0 });
eq('forward: tap on another block – appended at its end', forwardChange(['one', 'one'], 'oneZ', 'two', 3), { text: 'twoZ', at: 4 });
eq('forward: caret beyond the text is clamped', forwardChange(['a'], 'ab', 'xy', 9), { text: 'xyb', at: 3 });
eq('forward: no change', forwardChange(['a', 'a'], 'a', 'xy', 0), null);

// ---------- shortcuts list: one row per outcome (keys and Markdown side by side) ----------
{
  const rows = (q: string, apple: boolean) => filterShortcuts(q, apple).flatMap((g) => g.items.map((s) => `${g.id}: ${s.does}`));
  eq('list: "bold" finds exactly one row', rows('bold', true), ['inline: Bold']);
  eq('list: "**bold**" finds the same row', rows('**bold**', true), ['inline: Bold']);
  eq('list: "⌘B" finds Bold (Apple)', rows('⌘B', true), ['inline: Bold']);
  eq('list: "ctrl+b" finds Bold (others)', rows('ctrl+b', false), ['inline: Bold']);
  const bold = SHORTCUT_GROUPS.find((g) => g.id === 'inline')!.items.find((s) => s.does === 'Bold')!;
  eq('list: the Bold row shows the key and the Markdown', [combosFor(bold, true, false).map((c) => comboText(c.keys, true)), bold.type], [['⌘B'], ['**bold**', '__bold__']]);
  for (const [md, does] of [['*italic*', 'Italic'], ['~~strike~~', 'Strikethrough'], ['`code`', 'Inline code'], ['==highlight==', 'Highlight']] as const) {
    const row = SHORTCUT_GROUPS.flatMap((g) => g.items).filter((s) => s.type?.includes(md));
    eq(`list: ${does} is one row with keys and ${md}`, row.map((s) => [s.does, (s.keys ?? []).length > 0]), [[does, true]]);
  }
  eq('list: "[text](" is the ⌘K row', rows('[text](', true), ['links: Link with your own text']);
  // No group lists the same outcome twice.
  for (const g of SHORTCUT_GROUPS) {
    const seen = g.items.map((s) => s.does.toLowerCase());
    eq(`list: ${g.id} has one row per outcome`, seen.filter((d, i) => seen.indexOf(d) !== i), []);
  }
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
