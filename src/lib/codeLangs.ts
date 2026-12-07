/**
 * Code block languages (pure, no imports – also used by the Markdown paste parser and the model).
 * A code block's language is the `lang` cell of its block row: one of CODE_LANGS' ids; '' / absent = plain text.
 * Highlighting: ./codeHighlight.ts.
 */
export type CodeLang = 'html' | 'css' | 'js' | 'ts' | 'xml' | 'java' | 'sql';

/** The dropdown's entries after "Plain text", in this order. */
export const CODE_LANGS: { id: CodeLang; label: string }[] = [
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'js', label: 'JavaScript' },
  { id: 'ts', label: 'TypeScript' },
  { id: 'xml', label: 'XML' },
  { id: 'java', label: 'Java' },
  { id: 'sql', label: 'SQL' },
];

export const PLAIN_LABEL = 'Plain text';

/** Names accepted after ``` (typed or pasted) and in `language-…` classes, lower case. */
const ALIASES: Record<string, CodeLang> = {
  html: 'html', htm: 'html', xhtml: 'html',
  css: 'css',
  js: 'js', javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js',
  ts: 'ts', typescript: 'ts', tsx: 'ts',
  xml: 'xml', svg: 'xml',
  java: 'java',
  sql: 'sql',
};

/** A language name or alias (any case) → the stored id, or '' when it isn't one of ours. */
export function codeLang(name: unknown): CodeLang | '' {
  if (typeof name !== 'string') return '';
  return ALIASES[name.trim().toLowerCase()] ?? '';
}

/** "TypeScript", or "Plain text" for none / an unknown value. */
export function langLabel(lang: unknown): string {
  const id = codeLang(lang);
  return CODE_LANGS.find((l) => l.id === id)?.label ?? PLAIN_LABEL;
}

/** The language of a fence's info string (```ts title="x" → 'ts'), '' when none or unknown. */
export function fenceLang(info: string): CodeLang | '' {
  return codeLang(info.trim().split(/[\s{,]/)[0] ?? '');
}

/**
 * Right after typing ``` (the block just became code): the text is a language name followed by a space or a line
 * break (`ts ` / `ts\n`) → that language; anything else → ''. A word that isn't a language stays text, as before.
 */
export function typedFenceLang(text: string): CodeLang | '' {
  const m = text.match(/^([A-Za-z]+)[ \n]$/);
  return m ? codeLang(m[1]) : '';
}
