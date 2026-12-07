/**
 * Feedback checks: the prefilled GitHub issue link (src/lib/issues.ts), old in-app feedback turned into issue
 * drafts (src/data/legacyFeedback.ts) and the "Include app info" attachment (src/lib/appInfo.ts). Issues are
 * public, so the app info must never carry note text, titles, ids, e-mail addresses or URLs – unless the person
 * explicitly attaches the page's content.
 *
 *   npm run test:feedback
 */
import { readFileSync } from 'node:fs';
import { createMergeableStore } from 'tinybase';
import { LEGACY_FEEDBACK, legacyToDraft, removeLegacyFeedback } from '@/data/legacyFeedback';
import { setSyncStatus } from '@/data/local';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { attachment, installErrorBuffer, pageIdOf } from '@/lib/appInfo';
import { ISSUE_KINDS, issueUrl, OPEN_ISSUES_URL } from '@/lib/issues';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
const ok = (name: string, cond: boolean, detail?: unknown) => {
  if (!cond) {
    fails++;
    console.log(`✗ ${name}${detail === undefined ? '' : `\n  ${JSON.stringify(detail)}`}`);
  } else console.log(`✓ ${name}`);
};
const g = globalThis as any;

// ---------- issue links ----------

const params = (url: string) => Object.fromEntries(new URL(url).searchParams);

{
  const { url, shortened } = issueUrl({ kind: 'bug', title: '  Crash on paste  ', description: ' It crashed.\n', appInfo: 'info' });
  eq('issue: bug form, trimmed title and description, app info', params(url), { template: 'bug.yml', title: 'Crash on paste', description: 'It crashed.', 'app-info': 'info' });
  ok('issue: goes to the repository’s new-issue page', url.startsWith(OPEN_ISSUES_URL + '/new?'), url);
  eq('issue: a short one is not shortened', shortened, false);
}
eq('issue: no description, no app info → only template and title', params(issueUrl({ kind: 'feature', title: 'Idea', description: '  ' }).url), { template: 'feature.yml', title: 'Idea' });
eq('issue: an unknown kind falls back to the feature form', params(issueUrl({ kind: 'nope' as any, title: 't', description: '' }).url).template, 'feature.yml');
eq('issue: special characters survive the link', params(issueUrl({ kind: 'question', title: 'a&b=c?#ü', description: '100% <ok>' }).url), { template: 'question.yml', title: 'a&b=c?#ü', description: '100% <ok>' });

{
  const long = Array.from({ length: 3000 }, (_, i) => `line ${i} ünïcødé`).join('\n');
  const { url, shortened } = issueUrl({ kind: 'bug', title: 'Long', description: long, appInfo: 'x' });
  ok('issue: a long description is shortened', shortened);
  ok('issue: the shortened link stays below GitHub’s limit', url.length <= 7500, url.length);
  ok('issue: …but uses most of it', url.length > 7000, url.length);
  const d = params(url).description;
  ok('issue: the cut keeps the beginning and says so', long.startsWith(d.replace(/\n\n\(Shortened to fit the link – please add the rest here.\)$/, '')) && d.endsWith('please add the rest here.)'), d.slice(-80));
  eq('issue: app info is kept when the description is cut', params(url)['app-info'], 'x');
}

// Every kind's form exists and takes the fields the link fills in.
for (const k of ISSUE_KINDS) {
  let yml = '';
  try {
    yml = readFileSync(new URL(`../.github/ISSUE_TEMPLATE/${k.template}`, import.meta.url), 'utf8');
  } catch {}
  ok(`issue form ${k.template}: exists with "description" and "app-info" fields and the ${k.label} label`,
    /id: description\b/.test(yml) && /id: app-info\b/.test(yml) && yml.includes(k.label), k);
}

// ---------- legacy feedback ----------

eq('legacy: a bug keeps its kind, title and body', legacyToDraft({ kind: 'bug', title: ' Broken ', body: ' Steps \n' }), { kind: 'bug', title: 'Broken', description: 'Steps' });
eq('legacy: layout and idea become feature requests', [legacyToDraft({ kind: 'layout' }).kind, legacyToDraft({ kind: 'idea' }).kind, legacyToDraft({ kind: 'odd' }).kind], ['feature', 'feature', 'feature']);
eq('legacy: no title → the body’s first line (max 80 chars)', legacyToDraft({ body: 'x'.repeat(100) + '\nsecond' }).title, 'x'.repeat(80));
eq('legacy: nothing at all → "Feedback"', legacyToDraft({}), { kind: 'feature', title: 'Feedback', description: '' });
eq('legacy: odd cell types don’t throw', legacyToDraft({ title: 5 as any, body: 7 as any }), { kind: 'feature', title: '5', description: '7' });

const reset = () => store.setMergeableContent(createMergeableStore().getMergeableContent());
reset();
const { rootPageId } = M.createSpace('Mine');
store.setRow(LEGACY_FEEDBACK, 'f1', { title: 'old', body: 'b', kind: 'bug', createdAt: 1 });
store.setRow(LEGACY_FEEDBACK, 'f2', { title: 'other', body: 'c', kind: 'idea', createdAt: 2 });
const notesBefore = JSON.stringify([store.getTable('pages'), store.getTable('blocks')]);
removeLegacyFeedback('f1');
eq('legacy: removing one leaves the others', store.getRowIds(LEGACY_FEEDBACK), ['f2']);
eq('legacy: removing feedback touches no notes', JSON.stringify([store.getTable('pages'), store.getTable('blocks')]), notesBefore);

// ---------- app info ----------

const SECRET = 'Secret diary entry';
M.setPageTitle(rootPageId, 'Private title');
const first = M.liveBlockIds(rootPageId)[0] ?? M.addBlock(rootPageId, null);
M.updateBlock(first, { type: 'h1', text: SECRET });
const todo = M.addBlock(rootPageId, first, { type: 'todo', text: 'buy milk', checked: true });
const task = M.addBlock(rootPageId, todo, { type: 'task', text: 'call mum', due: '2026-12-24' });
const code = M.addBlock(rootPageId, task, { type: 'code', text: 'a\nb\nc', lang: 'js', indent: 1 });
const n1 = M.addBlock(rootPageId, code, { type: 'numbered', text: 'one' });
const n2 = M.addBlock(rootPageId, n1, { type: 'numbered', text: 'two' });
const quote = M.addBlock(rootPageId, n2, { type: 'quote', text: 'line1\nline2' });
const div = M.addBlock(rootPageId, quote, { type: 'divider' });
const img = M.addBlock(rootPageId, div, { type: 'image', image: 'data:image/png;base64,AAAA' });
const table = M.addTableBlock(rootPageId, img, [['h1', 'h2'], ['c1', 'c2'], ['c3', 'c4']]);
const sub = M.addSubpage(rootPageId, table, 'Child page');
const bullet = M.addBlock(rootPageId, sub.blockId, { type: 'bullet', text: 'h2 bullet' });
const h2 = M.addBlock(rootPageId, bullet, { type: 'h2', text: 'heading two' });
M.addBlock(rootPageId, h2, { type: 'h3', text: 'heading three' });

eq('page id: from the editor route of a live page', pageIdOf(`/page/${rootPageId}?x=1`), rootPageId);
eq('page id: not for a page that doesn’t exist', pageIdOf('/page/nope'), undefined);
eq('page id: not for other screens', pageIdOf('/settings'), undefined);

eq('attachment: nothing asked for → empty', attachment(`/page/${rootPageId}`, { info: false, pageContent: false }), '');

installErrorBuffer();
installErrorBuffer(); // twice is harmless
// The wrapped console.error still prints to stderr: keep the test output clean.
const silence = (fn: () => void) => {
  const w = process.stderr.write;
  process.stderr.write = (() => true) as any;
  try { fn(); } finally { process.stderr.write = w; }
};
silence(() => {
  console.error('Failed to load "My secret note" from https://example.com/notes/private?id=123#x for me@example.org');
  console.error('Failed to load "My secret note" from https://example.com/notes/private?id=123#x for me@example.org');
  const e = new Error('Block AbCdEfGhIjKlMnOpQr not found in \'Groceries\'');
  e.stack = 'Error: x\n    at render (http://localhost:8081/src/editor/BlockRow.tsx:42:7)';
  console.error('Uncaught', e);
  console.error({ odd: true });
});

g.__rn = { window: { width: 390.4, height: 844 }, scheme: 'dark', expoConfig: { version: '1.0.42' } };
setSyncStatus('synced');
const info = attachment(`/page/${rootPageId}`, { info: true, pageContent: false });
console.log(info.split('\n').map((l) => '    ' + l).join('\n'));
ok('app info: in a collapsed Details block', info.startsWith('<details><summary>App info</summary>') && info.endsWith('</details>'));
ok('app info: version, window, theme, screen', info.includes('- Version: 1.0.42') && info.includes('- Window: 390×844, dark theme') && info.includes('- Screen: page editor'), info);
ok('app info: counts with correct plurals', info.includes('- Data: 1 space, 2 pages,') && / \d+ blocks\n/.test(info), info);
ok('app info: sync status', info.includes('- Sync: on, synced'), info);
ok('app info: the page’s structure, types only', info.includes('- Page structure: h1 (18 chars) · checkbox ✓ (8) · to-do ☐ (8) · ↳ code (3 lines) · numbered (3)') && info.includes('table (3×2)') && info.includes('sub-page'), info);
for (const leak of [SECRET, 'Private title', 'buy milk', 'call mum', 'Child page', 'My secret note', 'example.com', 'me@example.org', 'AbCdEfGhIjKlMnOpQr', 'Groceries', rootPageId, 'base64']) {
  ok(`app info: never contains “${leak}”`, !info.includes(leak));
}
ok('app info: a repeated error is counted, not repeated', /Failed to load "…" from private\?? for <email>.*×2|Failed to load "…" from private for <email>` ×2/.test(info), info);
ok('app info: errors keep file:line of the stack', info.includes('BlockRow.tsx:42:7'), info);
ok('app info: ids in error text are hidden', info.includes('Block <id> not found'), info);

eq('app info: screens are named by type', ['/', '/todos', '/trash', '/settings', '/feedback', '/shortcuts', '/what'].map((p) => attachment(p, { info: true, pageContent: false }).match(/- Screen: (.*)/)?.[1]), ['start', 'To-dos', 'Trash', 'Settings', 'Feedback', 'Shortcuts', 'other']);
ok('app info: no page structure off the editor', !attachment('/settings', { info: true, pageContent: false }).includes('Page structure'));

setSyncStatus('off');
ok('app info: sync off', attachment('/', { info: true, pageContent: false }).includes('- Sync: off'));

// Platforms.
const platformOf = (rn: object, ua = '') => {
  g.__rn = { ...rn };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true });
  return attachment('/', { info: true, pageContent: false }).match(/- Platform: (.*)/)?.[1];
};
eq('platform: iOS', platformOf({ OS: 'ios', Version: '26.1' }), 'iOS 26.1');
eq('platform: Android', platformOf({ OS: 'android', Version: 36 }), 'Android (API 36)');
const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  safariIPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  operaAndroid: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 OPR/80.0.0.0',
};
eq('platform: web browsers by name and major version', Object.values(UA).map((ua) => platformOf({}, ua)), [
  'web, Chrome 141 on macOS', 'web, Edge 141 on Windows', 'web, Firefox 140 on Linux', 'web, Safari 18 on iOS', 'web, Opera 80 on Android',
]);
eq('platform: something unknown', platformOf({}, 'curl/8'), 'web, browser on unknown OS');
g.__rn = undefined;

// Page content: only when asked for, as Markdown, never image data.
const withContent = attachment(`/page/${rootPageId}`, { info: true, pageContent: true });
ok('content: replaces the structure line', !withContent.includes('Page structure') && withContent.includes('<details><summary>Page content</summary>'));
const md = withContent.split('~~~~markdown\n')[1]?.split('\n~~~~')[0] ?? '';
console.log(md.split('\n').map((l) => '    ' + l).join('\n'));
for (const want of [`# ${SECRET}`, '- [x] buy milk', '- [ ] call mum (due 2026-12-24)', '1. one', '2. two', '> line1  \nline2', '---', '[image]', '[sub-page: Child page]', '| h1 | h2 |', '- h2 bullet', '## heading two', '### heading three', '  ```js\n  a\n  b\n  c\n  ```']) {
  ok(`content: has ${JSON.stringify(want)}`, md.includes(want), md);
}
ok('content: no image data', !md.includes('base64'));
eq('content: only content, no app info when info is off', attachment(`/page/${rootPageId}`, { info: false, pageContent: true }).startsWith('<details><summary>Page content</summary>'), true);
eq('content: off the editor there is nothing to attach', attachment('/settings', { info: false, pageContent: true }), '');

// A huge page is cut to fit the link.
{
  const { rootPageId: big } = M.createSpace('Big');
  let after: string | null = null;
  for (let i = 0; i < 80; i++) after = M.addBlock(big, after, { type: 'text', text: `paragraph ${i} ` + 'lorem ipsum '.repeat(10) });
  const out = attachment(`/page/${big}`, { info: false, pageContent: true });
  ok('content: a long page is shortened with a note', /\(…and \d+ more blocks, shortened to fit the link\)/.test(out), out.slice(-200));
  ok('content: and fits the link budget', encodeURIComponent(out).length < 4000, encodeURIComponent(out).length);
  const structureLine = attachment(`/page/${big}`, { info: true, pageContent: false }).match(/- Page structure: (.*)/)?.[1] ?? '';
  ok('structure: capped at 50 blocks', /· …and 3\d more$/.test(structureLine), structureLine.slice(-60));
  const { rootPageId: empty } = M.createSpace('Empty');
  for (const id of M.liveBlockIds(empty)) M.trashBlock(id);
  ok('structure: an empty page', attachment(`/page/${empty}`, { info: true, pageContent: false }).includes('- Page structure: empty'));
  eq('content: an empty page', attachment(`/page/${empty}`, { info: false, pageContent: true }).includes('(empty page)'), true);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
