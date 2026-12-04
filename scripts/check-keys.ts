/** Checks Enter / Shift+Enter in block text fields (src/editor/keys.ts) and the app-wide keys (src/lib/globalKeys.ts): `npm run test:keys`. */
import { enterAction, splitOnInput, textChange } from '../src/editor/keys.ts';
import { globalKeyAction } from '../src/lib/globalKeys.ts';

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
  eq(`${name}: Mod+Shift+I sends feedback`, globalKeyAction(press('I', { ...mod, shift: true }), env), 'feedback');
}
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
  eq(`${name}: Mod+Shift+I opens feedback (idempotent with the menu)`, globalKeyAction(press('I', { ...mod, shift: true }), env), 'feedback');
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
