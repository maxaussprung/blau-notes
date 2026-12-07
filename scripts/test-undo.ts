/**
 * Undo/redo checks (src/editor/undo.ts): only this device's edits are undoable – not the startup load, not
 * another tab's or device's changes merged in (same public calls the persister and synchronizer use) – and an
 * undo never overwrites a cell that changed remotely since. Plus the Markdown-shortcut steps.
 *
 *   npm run test:undo
 */
import { createMergeableStore } from 'tinybase';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { applyShortcut } from '@/editor/editor';
import { breakUndoStep, redo, startUndo, undo } from '@/editor/undo';
import { toggleFormat } from '@/lib/inlineFormat';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
/** Next event: separate edits are separate steps (one tick's transactions form one step). */
const tick = () => new Promise((r) => setTimeout(r, 0));
/**
 * Longer than the typing pause, so typing starts a new step. The clock is moved on instead of waited for (the
 * check runs once per mutant in `npm run mutation`); it only ever moves forward, so store stamps stay in order.
 */
let clockAhead = 0;
const realNow = Date.now;
Date.now = () => realNow() + clockAhead;
const pause = () => {
  clockAhead += 1100;
  return tick();
};
const block = (id: string) => ({ type: store.getCell('blocks', id, 'type'), text: store.getCell('blocks', id, 'text') });

/** A copy of the store edited elsewhere, merged back like sync (or the persister for another tab) does. */
function otherDevice(edit: (other: ReturnType<typeof createMergeableStore>) => void) {
  const other = createMergeableStore();
  other.setMergeableContent(store.getMergeableContent());
  edit(other);
  store.applyMergeableChanges(other.getMergeableContent());
}

async function main() {
  // ---------- startup load ----------
  // Data saved by an earlier session, loaded like the persister does, then recording starts.
  const earlier = createMergeableStore();
  earlier.setRow('spaces', 's0', { rootPageId: 'p0', order: 1, createdAt: 1 });
  earlier.setRow('pages', 'p0', { spaceId: 's0', parentBlockId: '', title: 'Loaded', createdAt: 1, updatedAt: 1 });
  earlier.setRow('blocks', 'b0', { pageId: 'p0', type: 'text', text: 'loaded', indent: 0, order: 'a', createdAt: 1, updatedAt: 1 });
  store.setMergeableContent(earlier.getMergeableContent());
  M.repairTree(); // the app repairs right after loading, before recording starts
  startUndo();
  eq('startup load: nothing to undo', undo(), false);
  // The first edit after startup must be undoable (a repair before startUndo used to swallow it).
  M.updateBlock('b0', { text: 'first edit' });
  await tick();
  eq('first edit after startup: undo works', !!undo(), true);
  eq('first edit undone', block('b0').text, 'loaded');
  // The persister reloading (another tab saved) after recording started.
  earlier.setCell('blocks', 'b0', 'text', 'from another tab');
  store.setMergeableContent(earlier.getMergeableContent());
  eq('reload from storage applied', block('b0').text, 'from another tab');
  eq('reload from storage: nothing to undo', undo(), false);
  await tick();

  // ---------- local edits ----------
  const { rootPageId: P } = M.createSpace('Undo');
  await tick();
  const a = M.addBlock(P, null, { text: '' });
  await tick();
  M.updateBlock(a, { text: 'hello' });
  await tick();
  M.updateBlock(a, { text: 'hello world' });
  await tick();
  const r1 = undo();
  eq('undo: last edit', block(a).text, 'hello');
  eq('undo: caret at the change', r1, { kind: 'block', id: a, caret: 5 });
  undo();
  eq('undo again', block(a).text, '');
  eq('redo', (redo(), block(a).text), 'hello');
  eq('redo again', (redo(), block(a).text), 'hello world');
  eq('nothing more to redo', redo(), false);
  await tick();

  // ---------- remote changes are never undone ----------
  const b = M.addBlock(P, a, { text: 'mine' });
  await tick();
  otherDevice((o) => o.setCell('blocks', a, 'text', 'theirs'));
  otherDevice((o) => o.setRow('blocks', 'remote', { pageId: P, type: 'text', text: 'remote block', indent: 0, order: 'zz', createdAt: 2, updatedAt: 2 }));
  await tick();
  undo(); // the local insert of b, not the remote edits
  eq('remote: undo takes back the local insert', store.hasRow('blocks', b), false);
  eq('remote: their text stays', block(a).text, 'theirs');
  eq('remote: their block stays', block('remote').text, 'remote block');
  redo();
  eq('remote: redo brings the local insert back', block(b).text, 'mine');
  await tick();

  // ---------- a cell changed remotely since is skipped ----------
  M.updateBlock(b, { text: 'mine, edited' });
  await tick();
  otherDevice((o) => o.setCell('blocks', b, 'text', 'edited remotely'));
  await tick();
  undo();
  eq('skip: undo leaves the remotely changed cell alone', block(b).text, 'edited remotely');
  await tick();

  // ---------- moving a page in the sidebar tree: one step, like Move to… ----------
  {
    const { rootPageId: R } = M.createSpace('tree');
    const A = M.addSubpage(R, undefined, 'A');
    const t = M.addBlock(R, undefined, { text: 'between' });
    const B = M.addSubpage(R, undefined, 'B');
    await tick();
    const where = () => JSON.stringify([store.getCell('blocks', A.blockId, 'pageId'), M.liveBlockIds(R)]);
    const was = where();
    M.movePage(A.childPageId, B.childPageId);
    await tick();
    eq('page move: A is in B', M.childPages(B.childPageId), [A.childPageId]);
    eq('page move: one undo step puts it back', [!!undo(), where()], [true, was]);
    eq('page move: redo', [!!redo(), M.childPages(B.childPageId)], [true, [A.childPageId]]);
    undo();
    await tick();
    eq('page move: refused or no-op moves write nothing', [M.movePage(A.childPageId, A.childPageId), M.movePage(A.childPageId, R, { before: R })], [false, false]);
    M.movePage(A.childPageId, R, { before: B.childPageId });
    await tick();
    eq('page move between rows', M.liveBlockIds(R), [t, A.blockId, B.blockId]);
    undo();
    eq('page move: undo takes back only the real move', M.liveBlockIds(R), [A.blockId, t, B.blockId]);
    await tick();
  }

  // ---------- a page dragged from the sidebar into a page: a link block, one step ----------
  {
    const { rootPageId: R } = M.createSpace('links');
    const t = M.addBlock(R, undefined, { text: 'first' });
    const { rootPageId: other } = M.createSpace('elsewhere');
    await tick();
    const id = M.insertPageLinkBlock(R, t, other);
    await tick();
    eq('link drop: a block with the link, before the spot', [M.liveBlockIds(R), block(id).text], [[id, t], '[elsewhere](page:' + other + ')']);
    eq('link drop: one undo step takes it away', [undo() !== false, M.liveBlockIds(R)], [true, [t]]);
    eq('link drop: redo', [redo() !== false, M.liveBlockIds(R)], [true, [id, t]]);
    undo();
    await tick();
  }

  // ---------- Markdown shortcuts ----------
  const cases: [string, string][] = [
    ['# ', 'h1'], ['## ', 'h2'], ['- ', 'bullet'], ['1. ', 'numbered'], ['[] ', 'todo'], ['() ', 'task'], ['> ', 'quote'], ['```', 'code'],
  ];
  for (const [prefix, type] of cases) {
    await pause();
    const id = M.addBlock(P, null, { text: '' });
    await tick();
    // Type the prefix one key at a time, like BlockRow: all but the last key are plain writes.
    for (let i = 1; i < prefix.length; i++) {
      M.updateBlock(id, { text: prefix.slice(0, i) });
      await tick();
    }
    applyShortcut(id, prefix.slice(0, -1), prefix, prefix.length);
    eq(`"${prefix}" converts`, block(id), { type, text: '' });
    await tick();
    const t = undo();
    eq(`"${prefix}" undo: typed text back in a paragraph`, block(id), { type: 'text', text: prefix });
    eq(`"${prefix}" undo: caret after it`, t, { kind: 'block', id, caret: prefix.length });
    undo();
    eq(`"${prefix}" second undo removes it`, block(id), { type: 'text', text: '' });
    redo();
    redo();
    eq(`"${prefix}" redo converts again`, block(id), { type, text: '' });
    await tick();
  }
  await pause();
  const d = M.addBlock(P, null, { text: '' });
  await tick();
  M.updateBlock(d, { text: '-' });
  await tick();
  M.updateBlock(d, { text: '--' });
  await tick();
  applyShortcut(d, '--', '---', 3);
  eq('"---" becomes a divider', block(d).type, 'divider');
  await tick();
  undo();
  eq('"---" undo: text "---" back', block(d), { type: 'text', text: '---' });
  undo();
  eq('"---" second undo removes it', block(d), { type: 'text', text: '' });

  // Formatting the selection (toolbar / ⌘B, like BlockRow.runFormat) is one step of its own, even right after typing.
  await pause();
  const g = M.addBlock(P, null, { text: '' });
  await tick();
  for (const s of ['h', 'hi', 'hi ', 'hi y', 'hi yo']) {
    M.updateBlock(g, { text: s });
    await tick();
  }
  const fmt = toggleFormat('hi yo', 3, 5, 'highlight');
  breakUndoStep();
  M.updateBlock(g, { text: fmt.text });
  await tick();
  M.updateBlock(g, { text: fmt.text + '!' });
  await tick();
  eq('formatted, then typed', block(g).text, 'hi ==yo==!');
  undo();
  eq('format: undo the typing after it', block(g).text, 'hi ==yo==');
  undo();
  eq('format: one undo removes the highlight only', block(g).text, 'hi yo');
  redo();
  eq('format: redo', block(g).text, 'hi ==yo==');

  // Tree repair (after sync/import) is housekeeping, never an undo step.
  await pause();
  const e = M.addBlock(P, null, { text: 'kept' });
  await tick();
  const f = M.addBlock(P, e, { text: 'twin' });
  await tick();
  await pause();
  store.setCell('blocks', f, 'order', store.getCell('blocks', e, 'order')!); // broken, as a merge could leave it
  await tick();
  await pause();
  M.updateBlock(e, { text: 'kept2' });
  await tick();
  eq('repair fixed something', M.repairTree() > 0, true);
  await tick();
  undo();
  eq('undo after a repair undoes the last edit, not the repair', store.getCell('blocks', e, 'text'), 'kept');

  // ---------- a code block's language (the dropdown: its own step, apart from the typing around it) ----------
  {
    const c = M.addBlock(P, null, { type: 'code', text: '' });
    await tick();
    await pause();
    M.updateBlock(c, { text: 'let a' });
    breakUndoStep();
    M.updateBlock(c, { lang: 'ts' });
    breakUndoStep();
    M.updateBlock(c, { text: 'let a = 1' });
    await tick();
    const lang = () => store.getCell('blocks', c, 'lang') ?? '';
    undo();
    eq('language: undo takes back the typing after it first', [store.getCell('blocks', c, 'text'), lang()], ['let a', 'ts']);
    undo();
    eq('language: then the language change', [store.getCell('blocks', c, 'text'), lang()], ['let a', '']);
    redo();
    eq('language: redo sets it again', lang(), 'ts');
    M.updateBlock(c, { lang: 'java' });
    await tick();
    undo();
    eq('language: undo a change back to the previous language', lang(), 'ts');
  }

  // ---------- primary space (★) ----------
  {
    const first = M.primarySpaceId();
    const { spaceId } = M.createSpace('Starred');
    await tick();
    M.setPrimarySpace(spaceId);
    await tick();
    eq('star: moved', M.primarySpaceId(), spaceId);
    undo();
    eq('star: undo gives it back', M.primarySpaceId(), first);
    redo();
    eq('star: redo moves it again', M.primarySpaceId(), spaceId);
  }

  console.log(fails ? `\n${fails} failed` : '\nall passed');
  process.exit(fails ? 1 : 0);
}

main();
