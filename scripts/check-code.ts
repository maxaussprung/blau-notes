/** Code block languages: aliases, fences, tokenizer kinds per language, size cap, token colour contrast (src/lib/codeHighlight.ts). */
import { HIGHLIGHT_LIMIT, tokenizeCode, TOKEN_KINDS, type TokenKind } from '../src/lib/codeHighlight.ts';
import { CODE_LANGS, codeLang, fenceLang, langLabel, typedFenceLang } from '../src/lib/codeLangs.ts';
import { minContrast } from '../src/ui/contrast.ts';
import { themes } from '../src/ui/theme.ts';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};
const ok = (name: string, cond: boolean, detail = '') => eq(name + (detail ? ` (${detail})` : ''), cond, true);

// names and aliases
eq('seven entries in the dropdown order', ['Plain text', ...CODE_LANGS.map((l) => l.label)], ['Plain text', 'HTML', 'CSS', 'JavaScript', 'TypeScript', 'XML', 'Java']);
eq('aliases', ['javascript', 'JS', 'typescript', 'TS', 'tsx', 'html', 'HTM', 'xml', 'css', 'java'].map(codeLang), ['js', 'js', 'ts', 'ts', 'ts', 'html', 'html', 'xml', 'css', 'java']);
eq('unknown names are plain', ['python', '', ' ', 'jav', undefined, 42].map(codeLang), ['', '', '', '', '', '']);
eq('labels', ['ts', 'js', '', 'nope', undefined].map(langLabel), ['TypeScript', 'JavaScript', 'Plain text', 'Plain text', 'Plain text']);
eq('fence info strings', ['ts', ' typescript ', 'js title="a.js"', 'java{1,3}', 'python', ''].map(fenceLang), ['ts', 'ts', 'js', 'java', '', '']);
eq('typed after ```: name + space or Enter', ['ts ', 'java\n', 'JavaScript ', 'ts', 'python ', 'ts x', ' ts '].map(typedFenceLang), ['ts', 'java', 'js', '', '', '', '']);

// tokens
const kinds = (text: string, lang: string) => {
  const toks = tokenizeCode(text, lang) ?? [];
  eq(`${lang}: runs join back to the text`, toks.map((t) => t.text).join(''), text);
  return new Set(toks.filter((t) => t.kind).map((t) => t.kind!));
};
const has = (lang: string, text: string, want: TokenKind[], also?: (toks: ReturnType<typeof tokenizeCode>) => void) => {
  const got = kinds(text, lang);
  const missing = want.filter((k) => !got.has(k));
  eq(`${lang}: ${want.join(', ')}`, missing, []);
  also?.(tokenizeCode(text, lang));
};
const kindOfRun = (toks: ReturnType<typeof tokenizeCode>, text: string) => toks?.find((t) => t.text.includes(text))?.kind ?? 'plain';

has('ts', 'interface A { x: number } // note\nconst f = (a: string): A => `v${a}` + 42;\nclass B extends Base {}\nf("x");', ['keyword', 'comment', 'string', 'number', 'type', 'function'], (t) => {
  eq('ts: `const` is a keyword', kindOfRun(t, 'const'), 'keyword');
  eq('ts: `// note` is a comment', kindOfRun(t, '// note'), 'comment');
});
has('js', 'import x from "y";\nfunction add(a, b) { return a + b * 2; } /* block */\nconst re = /ab+c/g; add(1, true);', ['keyword', 'string', 'number', 'function', 'comment']);
has('html', '<!DOCTYPE html>\n<div class="card" id=\'b\'>Fish &amp; chips</div>\n<!-- note -->', ['tag', 'attr', 'string', 'comment', 'number'], (t) => {
  eq('html: brackets stay plain', kindOfRun(t, '<'), 'plain');
});
has('html', '<style>p { color: red !important; }</style>\n<script>let n = 1; console.log("x");</script>', ['tag', 'keyword', 'attr', 'number', 'string', 'function'], (t) => {
  eq('html: CSS inside <style> – the property', kindOfRun(t, 'color'), 'attr');
  eq('html: JS inside <script> – the keyword', kindOfRun(t, 'let'), 'keyword');
});
has('css', '@media (min-width: 600px) {\n  .card > p:hover { color: rgb(1, 2, 3) !important; background: url(x.png); } /* c */\n}', ['keyword', 'tag', 'attr', 'function', 'string', 'comment']);
has('xml', '<?xml version="1.0"?>\n<note lang="en"><![CDATA[x < y]]><to>Tove</to></note>', ['comment', 'tag', 'attr', 'string']);
has('java', '@Override\npublic static void main(String[] args) {\n  int x = 42; // c\n  System.out.println("hi" + \'c\');\n}', ['function', 'keyword', 'number', 'comment', 'string', 'type']);

eq('plain text yields no tokens', [tokenizeCode('const x = 1;', ''), tokenizeCode('const x = 1;', 'python'), tokenizeCode('', 'ts')], [null, null, null]);
const huge = 'let a = 1;\n'.repeat(Math.ceil((HIGHLIGHT_LIMIT + 1) / 11));
eq(`over ${HIGHLIGHT_LIMIT} characters: plain`, tokenizeCode(huge, 'ts'), null);
eq('just under the cap: highlighted', !!tokenizeCode(huge.slice(0, HIGHLIGHT_LIMIT), 'ts'), true);
eq('memoised: same text, same array', tokenizeCode('let q = 1;', 'ts') === tokenizeCode('let q = 1;', 'ts'), true);
eq('memoised per language', tokenizeCode('let q = 1;', 'ts') === tokenizeCode('let q = 1;', 'java'), false);

// speed at the cap (informational, and a loose bound so a pathological grammar shows up)
for (const lang of ['ts', 'html', 'java'] as const) {
  const sample = lang === 'html'
    ? '<div class="a"><p id="x">Hi &amp; bye</p><!-- c --></div>\n'
    : lang === 'java' ? 'public int add(int a, int b) { return a + b * 2; } // "c"\n' : 'function f(a: number, b = `t${1}`) { return a + 2; } // "c"\n';
  const text = sample.repeat(Math.ceil(HIGHLIGHT_LIMIT / sample.length)).slice(0, HIGHLIGHT_LIMIT - 1) + ' ';
  const t0 = performance.now();
  tokenizeCode(text, lang);
  const ms = performance.now() - t0;
  ok(`${lang}: ${HIGHLIGHT_LIMIT} characters tokenise in ${ms.toFixed(0)} ms`, ms < 500);
}

// token colours: AA (4.5:1) on the code block background, both themes
for (const mode of ['light', 'dark'] as const) {
  const t = themes[mode];
  for (const k of TOKEN_KINDS) {
    const c = minContrast(t.syntax[k], [t.codeBg]);
    ok(`${mode} ${k} ${t.syntax[k]} on ${t.codeBg}`, c >= 4.5, `${c.toFixed(2)}:1`);
  }
  eq(`${mode}: the kinds have distinct colours`, new Set(TOKEN_KINDS.map((k) => t.syntax[k])).size, TOKEN_KINDS.length);
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
