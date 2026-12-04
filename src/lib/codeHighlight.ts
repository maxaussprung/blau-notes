/**
 * Syntax highlighting of code blocks (pure: no React, no store – `npm run test:code`). The languages are in
 * ./codeLangs.ts.
 *
 * Tokens come from Prism (MIT, prismjs.com – the licence notice is in the README) loaded with only the grammars
 * these six languages need; Prism's token types are folded into a few kinds, each with one colour per theme
 * (`syntax` in src/ui/theme.ts).
 */
import './prismSetup';
import Prism from 'prismjs/components/prism-core.js';
import 'prismjs/components/prism-markup.js';
import 'prismjs/components/prism-css.js';
import 'prismjs/components/prism-clike.js';
import 'prismjs/components/prism-javascript.js';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-java.js';
import { codeLang, type CodeLang } from './codeLangs.ts';

export type TokenKind = 'comment' | 'string' | 'keyword' | 'number' | 'tag' | 'attr' | 'function' | 'type';
export const TOKEN_KINDS: TokenKind[] = ['comment', 'string', 'keyword', 'number', 'tag', 'attr', 'function', 'type'];
export type CodeToken = { text: string; kind?: TokenKind };

/** Longer code is shown plain (tokenising it would make typing and scrolling slow). */
export const HIGHLIGHT_LIMIT = 20000;

const GRAMMAR: Record<CodeLang, string> = { html: 'markup', xml: 'markup', css: 'css', js: 'javascript', ts: 'typescript', java: 'java' };

/** Prism token types (and aliases) → our kinds; `null` = plain text, whatever it sits in. Unlisted: like its parent. */
const KIND: Record<string, TokenKind | null> = {
  comment: 'comment', prolog: 'comment', doctype: 'comment', cdata: 'comment',
  string: 'string', char: 'string', regex: 'string', url: 'string', 'attr-value': 'string',
  keyword: 'keyword', rule: 'keyword', important: 'keyword',
  number: 'number', boolean: 'number', entity: 'number',
  tag: 'tag', selector: 'tag',
  'attr-name': 'attr', property: 'attr',
  function: 'function', annotation: 'function',
  'class-name': 'type', builtin: 'type',
  operator: null,
};

type PrismToken = InstanceType<typeof Prism.Token>;
type Stream = string | PrismToken | (string | PrismToken)[];

function kindOf(tok: PrismToken, parent: TokenKind | undefined): TokenKind | undefined {
  const aliases = tok.alias ? (Array.isArray(tok.alias) ? tok.alias : [tok.alias]) : [];
  if (tok.type === 'punctuation') {
    // Brackets and commas stay plain; the quotes around an attribute value are part of the string.
    return parent === 'string' && !aliases.includes('attr-equals') ? parent : undefined;
  }
  for (const name of [tok.type, ...aliases]) {
    if (name in KIND) return KIND[name] ?? undefined;
  }
  return parent;
}

function walk(s: Stream, kind: TokenKind | undefined, out: CodeToken[]) {
  if (typeof s === 'string') {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += s;
    else out.push(kind ? { text: s, kind } : { text: s });
  } else if (Array.isArray(s)) {
    for (const x of s) walk(x, kind, out);
  } else {
    walk(s.content as Stream, kindOf(s, kind), out);
  }
}

const cache = new Map<string, CodeToken[] | null>();
const CACHE_SIZE = 64;

/**
 * The code as coloured runs (joined, they are `text` again), or null when it is shown plain: no or unknown
 * language, empty, or longer than HIGHLIGHT_LIMIT. Memoised on (text, lang).
 */
export function tokenizeCode(text: string, lang: unknown): CodeToken[] | null {
  const id = codeLang(lang);
  if (!id || !text || text.length > HIGHLIGHT_LIMIT) return null;
  const key = id + '\u0000' + text;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out: CodeToken[] | null = [];
  try {
    walk(Prism.tokenize(text, Prism.languages[GRAMMAR[id]]), undefined, out);
  } catch {
    out = null; // never let a grammar problem break the editor: plain text
  }
  if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
