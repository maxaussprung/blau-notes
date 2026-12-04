/**
 * "Include app info" for feedback issues: a short, technical snapshot of the app's state.
 * Issues are public, so this never contains note content, titles, ids, space names or sync
 * server/user/key. Everything here is computed on demand; the error buffer lives in memory only.
 */
import Constants from 'expo-constants';
import { Appearance, Dimensions, Platform } from 'react-native';
import { statusStore } from '@/data/local';
import { Block, getBlock, getPage, isTextType, liveBlockIds, tableAxis, tableMarkdown } from '@/data/model';
import { store } from '@/data/store';
import { isDesktopApp } from './openUrl';
import { codeFence } from './pasteMarkdown';

// ---------- recent errors: last few console.error / uncaught errors, in memory only ----------

const MAX_ERRORS = 5;
const recent: { text: string; count: number }[] = [];

/** Strips anything that could be user content: quoted text, URLs (keeps file:line), ids, emails. */
export function scrub(s: string): string {
  return s
    .replace(/[a-z][\w+.-]*:\/\/[^\s)]+/gi, (url) => {
      const pos = url.match(/:\d+(:\d+)?$/)?.[0] ?? '';
      const file = url.replace(/:\d+(:\d+)?$/, '').split('?')[0].split('#')[0].split('/').pop() || 'url';
      return file + pos;
    })
    .replace(/(["'`“‘])[^"'`”’\n]*?(["'`”’])/g, '"…"')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
    .replace(/\b[0-9A-Za-z]{18}\b/g, '<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function describe(err: unknown, fallback = ''): string {
  if (err instanceof Error) {
    const at = (err.stack ?? '').split('\n').slice(1).map((l) => l.trim()).find((l) => l.startsWith('at ') || l.includes('@'));
    return scrub(`${err.name}: ${err.message}`) + (at ? ` (${scrub(at)})` : '');
  }
  return scrub(fallback || String(err));
}

export function recordError(err: unknown, fallback?: string) {
  const text = describe(err, fallback);
  if (!text) return;
  const last = recent[recent.length - 1];
  if (last?.text === text) last.count++;
  else recent.push({ text, count: 1 });
  if (recent.length > MAX_ERRORS) recent.shift();
}

let installed = false;
/** Starts collecting errors. Only the first string argument (a format string) and Error objects are kept. */
export function installErrorBuffer() {
  if (installed) return;
  installed = true;
  const orig = console.error;
  console.error = (...args: unknown[]) => {
    try {
      const err = args.find((a) => a instanceof Error);
      recordError(err ?? (typeof args[0] === 'string' ? args[0] : 'console.error'), typeof args[0] === 'string' ? args[0] : undefined);
    } catch {}
    orig.apply(console, args as any);
  };
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('error', (e) => recordError(e.error ?? e.message));
    window.addEventListener('unhandledrejection', (e) => recordError(e.reason));
  } else {
    const eu = (globalThis as any).ErrorUtils;
    const prev = eu?.getGlobalHandler?.();
    eu?.setGlobalHandler?.((e: unknown, fatal?: boolean) => {
      recordError(e);
      prev?.(e, fatal);
    });
  }
}

// ---------- the snapshot ----------

function platformLine(): string {
  if (Platform.OS === 'ios') return `iOS ${Platform.Version}`;
  if (Platform.OS === 'android') return `Android (API ${Platform.Version})`;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  if (isDesktopApp) return `desktop app on ${os}`;
  const m =
    ua.match(/(Edg|Firefox|OPR)\/(\d+)/) ?? ua.match(/(Chrome)\/(\d+)/) ?? (/Safari/.test(ua) ? ua.match(/(Version)\/(\d+)/) : null);
  const names: Record<string, string> = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' };
  const browser = m ? `${names[m[1]] ?? m[1]} ${m[2]}` : 'browser';
  return `web, ${browser} on ${os}`;
}

/** Route → screen type. Never ids or titles. */
export function screenType(path: string): string {
  if (path.startsWith('/page/')) return 'page editor';
  const known: Record<string, string> = { '/': 'start', '/todos': 'To-dos', '/trash': 'Trash', '/settings': 'Settings', '/feedback': 'Feedback', '/shortcuts': 'Shortcuts' };
  return known[path.split('?')[0]] ?? 'other';
}

// ---------- the open page: structure (no text) or, if asked for, its content ----------

const MAX_BLOCKS = 50;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Encoded-URL budget for page content, so the issue link stays valid. */
const CONTENT_BUDGET = 2800;

/** The page open in the editor, if the report is made from one. */
export function pageIdOf(path: string): string | undefined {
  const m = path.match(/^\/page\/([^/?#]+)/);
  return m && getPage(m[1]) ? m[1] : undefined;
}

const TYPE_NAME: Record<string, string> = { todo: 'checkbox', task: 'to-do', page: 'sub-page' };

/** e.g. "h1 (12 chars) · checkbox ✓ (40) · ↳ bullet (8) · code (3 lines)" – types only, never text. */
function structure(pageId: string): string {
  const ids = liveBlockIds(pageId);
  const parts = ids.slice(0, MAX_BLOCKS).map((id, i) => {
    const b = getBlock(id)!;
    let s = '↳ '.repeat(Math.max(0, b.indent)) + (TYPE_NAME[b.type] ?? b.type);
    if (b.type === 'todo' || b.type === 'task') s += b.checked ? ' ✓' : ' ☐';
    if (b.type === 'code') s += ` (${plural(b.text.split('\n').length, 'line')})`;
    else if (b.type === 'table') s += ` (${tableAxis(id, 'tableRows').length}×${tableAxis(id, 'tableCols').length})`;
    else if (isTextType(b.type)) s += i === 0 ? ` (${b.text.length} chars)` : ` (${b.text.length})`;
    return s;
  });
  if (!ids.length) return 'empty';
  return parts.join(' · ') + (ids.length > MAX_BLOCKS ? ` · …and ${ids.length - MAX_BLOCKS} more` : '');
}

function blockMarkdown(b: Block, n: number, id: string): string {
  const pad = '  '.repeat(Math.max(0, b.indent));
  const text = b.text.replace(/\n/g, '  \n' + pad);
  switch (b.type) {
    case 'h1': return `${pad}# ${text}`;
    case 'h2': return `${pad}## ${text}`;
    case 'h3': return `${pad}### ${text}`;
    case 'bullet': return `${pad}- ${text}`;
    case 'numbered': return `${pad}${n}. ${text}`;
    case 'todo': return `${pad}- [${b.checked ? 'x' : ' '}] ${text}`;
    case 'task': return `${pad}- [${b.checked ? 'x' : ' '}] ${text}${b.due ? ` (due ${b.due})` : ''}`;
    case 'quote': return `${pad}> ${text}`;
    case 'code': return codeFence(b.text, pad, b.lang);
    case 'divider': return '---';
    case 'table': return '\n' + tableMarkdown(id) + '\n'; // blank lines around, so it parses as a table
    case 'image': return `${pad}[image]`; // never the image data
    case 'page': return `${pad}[sub-page: ${getPage(b.childPageId)?.title || 'Untitled'}]`;
    default: return pad + text;
  }
}

/** The page as Markdown, capped to MAX_BLOCKS and the URL budget, with a note when cut. */
function content(pageId: string): string {
  const ids = liveBlockIds(pageId);
  const out: string[] = [];
  let n = 0;
  let used = 0;
  let i = 0;
  for (; i < Math.min(ids.length, MAX_BLOCKS); i++) {
    const b = getBlock(ids[i])!;
    n = b.type === 'numbered' ? n + 1 : 0;
    const md = blockMarkdown(b, n, ids[i]);
    const cost = encodeURIComponent(md + '\n').length;
    if (used + cost > CONTENT_BUDGET) break;
    out.push(md);
    used += cost;
  }
  if (i < ids.length) out.push('', `(…and ${ids.length - i} more blocks, shortened to fit the link)`);
  return out.join('\n') || '(empty page)';
}

// ---------- what gets attached ----------

/**
 * The exact Markdown attached to the issue: collapsed "Details" blocks. `info` adds the app
 * snapshot (with the page's structure when made from a page); `pageContent` adds the page's text
 * instead of its structure – only when the person explicitly asks for it.
 */
export function attachment(path: string, opts: { info: boolean; pageContent: boolean }): string {
  const pageId = pageIdOf(path);
  const sections: string[] = [];
  if (opts.info) {
    const { width, height } = Dimensions.get('window');
    const status = String(statusStore.getValue('status') ?? 'off');
    const lines = [
      `- Version: ${Constants.expoConfig?.version ?? 'unknown'}`,
      `- Platform: ${platformLine()}`,
      `- Window: ${Math.round(width)}×${Math.round(height)}, ${Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'} theme`,
      `- Screen: ${screenType(path)}`,
      `- Data: ${plural(store.getRowCount('spaces'), 'space')}, ${plural(store.getRowCount('pages'), 'page')}, ${plural(store.getRowCount('blocks'), 'block')}`,
      `- Sync: ${status === 'off' ? 'off' : `on, ${status}`}`,
    ];
    if (pageId && !opts.pageContent) lines.push(`- Page structure: ${structure(pageId)}`);
    if (recent.length) {
      lines.push('- Recent errors:');
      for (const e of recent) lines.push(`  - \`${e.text.replace(/`/g, "'")}\`${e.count > 1 ? ` ×${e.count}` : ''}`);
    } else lines.push('- Recent errors: none');
    sections.push(['<details><summary>App info</summary>', '', ...lines, '', '</details>'].join('\n'));
  }
  if (opts.pageContent && pageId) {
    sections.push(['<details><summary>Page content</summary>', '', '~~~~markdown', content(pageId), '~~~~', '', '</details>'].join('\n'));
  }
  return sections.join('\n\n');
}
