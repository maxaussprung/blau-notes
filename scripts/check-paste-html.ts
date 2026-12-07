/** Checks the HTML → blocks converter on realistic clipboard fixtures (scripts/fixtures/paste). */
import { readFileSync } from 'node:fs';
import { pastedGrid, parseTsv } from '../src/lib/cellPaste.ts';
import { choosePaste, domToBlocks, type DomNode } from '../src/lib/pasteHtml.ts';
import { parseMarkdown } from '../src/lib/pasteMarkdown.ts';

// ---- a tiny HTML parser, just enough for the fixtures (the app uses the browser's DOMParser) ----
const VOID = new Set(['BR', 'IMG', 'INPUT', 'HR', 'META', 'LINK', 'COL', 'SOURCE', 'WBR']);
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (/^#\d+$/.test(e) ? String.fromCharCode(Number(e.slice(1))) : /^#x[\da-f]+$/i.test(e) ? String.fromCharCode(parseInt(e.slice(2), 16)) : m));
type El = DomNode & { childNodes: DomNode[]; attrs: Record<string, string> };
function el(nodeName: string, attrs: Record<string, string> = {}): El {
  return { nodeType: 1, nodeName, nodeValue: null, childNodes: [], attrs, getAttribute: (a) => (a in attrs ? attrs[a] : null) };
}
function parse(html: string): El {
  const root = el('BODY');
  const stack: El[] = [root];
  const re = /<!--[\s\S]*?-->|<\/(\w+)\s*>|<(\w+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) top.childNodes.push({ nodeType: 3, nodeName: '#text', nodeValue: decode(m[4]), childNodes: [] });
    else if (m[2]) {
      const tag = m[2].toUpperCase();
      if (tag === 'HTML' || tag === 'BODY') continue;
      const attrs: Record<string, string> = {};
      for (const a of m[3].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      const node = el(tag, attrs);
      top.childNodes.push(node);
      if (!VOID.has(tag)) stack.push(node);
    } else if (m[1]) {
      const tag = m[1].toUpperCase();
      const i = stack.map((s) => s.nodeName).lastIndexOf(tag);
      if (i > 0) stack.length = i;
    }
  }
  return root;
}

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};
const fx = (f: string) => readFileSync(new URL(`./fixtures/paste/${f}`, import.meta.url), 'utf8');
const simple = (bs: ReturnType<typeof parseMarkdown>) => bs.map((b) => [b.type, b.text, b.indent, ...(b.checked !== undefined ? [b.checked] : []), ...(b.image ? [b.image] : []), ...(b.rows ? [b.rows, b.header] : [])]);
const html = (f: string) => simple(domToBlocks(parse(fx(f))));

eq('jira (Atlassian editor)', html('jira.html'), [
  ['h2', 'Goal', 0],
  ['text', 'Make **pasting** robust, see [NOTES-12](https://example.atlassian.net/browse/NOTES-12).', 0],
  ['h3', 'Steps', 0],
  ['numbered', 'Open the page', 0],
  ['numbered', 'Paste *anything*', 0],
  ['numbered', 'nested step', 1],
  ['todo', 'Write fixtures', 0, true],
  ['todo', 'Ship it', 0, false],
  ['quote', 'Quoted `inline()` text', 0],
  ['code', 'const a = 1;\nif (a) {\n  run();\n}', 0],
  ['table', '', 0, [['Key', 'Status'], ['NOTES-1', 'Done'], ['NOTES-2', 'In *progress*']], true],
  ['divider', '', 0],
]);
eq('confluence (server/DC)', html('confluence.html'), [
  ['h1', 'Overview', 0],
  ['text', 'Some **bold** and *italic* and struck words.\nSecond line.', 0],
  ['bullet', 'Top', 0],
  ['bullet', 'Child [link](https://confluence.example.com/x)', 1],
  ['bullet', 'Grandchild', 2],
  ['bullet', 'Other', 0],
  ['todo', 'Done task', 0, true],
  ['todo', 'Open task', 0, false],
  ['code', 'public class A {\n    int x;\n}', 0],
  ['table', '', 0, [['Name', 'Value'], ['a', '1']], true],
  ['image', 'cat', 0, 'https://confluence.example.com/download/attachments/1/cat.png'],
]);
eq('claude selection (html)', html('claude.html'), [
  ['text', 'Here is a plan:', 0],
  ['h2', 'Steps', 0],
  ['numbered', 'Install `tinybase`', 0],
  ['numbered', 'Write the **store**', 0],
  ['bullet', 'one table', 1],
  ['code', "const store = createStore();\nstore.setRow('t', 'r', {});", 0],
  ['quote', 'Note: it syncs.', 0],
  ['table', '', 0, [['A', 'B'], ['1', '2']], true],
]);
eq('claude copy button (markdown) = same blocks', simple(parseMarkdown(fx('claude.md'))), html('claude.html'));
eq('google docs wrapper', html('gdocs.html'), [['h1', 'Doc title', 0], ['text', 'Plain paragraph', 0], ['bullet', 'Point one', 0], ['bullet', 'Point two', 0]]);
eq('github task list', html('github-tasks.html'), [['todo', 'Done thing', 0, true], ['todo', 'Todo thing', 0, false]]);

eq('wikipedia: noise dropped, citations/links kept, layout table unwrapped, infobox image after the table', html('wikipedia.html'), [
  ['table', '', 0, [
    ['The Band', ''],
    ['Live in 2009', ''],
    ['Genres', '• [Indie pop](https://en.wikipedia.org/wiki/Indie_pop)\n• [power pop](https://en.wikipedia.org/wiki/Power_pop)'],
    ['Labels', 'Self-released'],
  ], true],
  ['image', 'Band on stage', 0, 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Band.jpg'],
  ['text', 'The **Band** covered [David Bowie](https://en.wikipedia.org/wiki/David_Bowie) and *[The Beatles (album)](https://en.wikipedia.org/wiki/The_Beatles_(album))*.[[11]](https://en.wikipedia.org/wiki/The_Band#cite_note-WA-13) Click me too.', 0],
  ['h2', 'Discography', 0],
  ['text', '**Studio albums**', 0],
  ['bullet', '*First Album* (2003)', 0],
  ['bullet', '*[Second Album](https://en.wikipedia.org/wiki/Second_Album)* (2005)', 0],
  ['image', '', 0, 'https://upload.wikimedia.org/ep.jpg'],
  ['text', 'The EP cover', 0],
  ['h2', 'References', 0],
  ['numbered', 'Doe, Jane (2025). ["Story"](https://example.com/story_one).', 0],
  ['numbered', 'Smith (2010).', 0],
]);
eq('lists and paragraphs inside table cells become lines', html('web-table.html'), [
  ['table', '', 0, [['Task', 'Notes'], ['Groceries', '• milk\n• eggs\n◦ free range'], ['Steps', '1. one\n2. two'], ['Text', 'first para\nsecond para']], true],
]);
const one = (h: string) => simple(domToBlocks(parse(h)));
eq('generic hidden things dropped', one('<p>a<span aria-hidden="true">x</span><span style="visibility:hidden">y</span><span class="sr-only">z</span>b</p><nav><a href="https://x.org">Home</a></nav><div role="navigation">Menu</div>'), [['text', 'ab', 0]]);
eq('unsafe and relative hrefs dropped, protocol-relative + tel kept', one('<p><a href="JavaScript:x">a</a> <a href="/wiki/Foo">b</a> <a href="//x.org/p">c</a> <a href="tel:+491">d</a> <a href="vbscript:x">e</a></p>'), [['text', 'a b [c](https://x.org/p) [d](tel:+491) e', 0]]);
eq('one-row table of lists is layout', one('<table><tr><td><ul><li>a</li><li>b</li></ul></td><td><p>c</p></td></tr></table>'), [['bullet', 'a', 0], ['bullet', 'b', 0], ['text', 'c', 0]]);
eq('<mark> → ==highlight== (nesting, no double marks)', one('<p>a <mark>hi <b>there</b></mark> <mark><mark>x</mark></mark> <b><mark>y</mark></b></p>'), [['text', 'a ==hi **there**== ==x== **==y==**', 0]]);
eq('google docs highlight spans → ==…==', one('<b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="background-color:transparent;">plain </span><span style="background-color:#ffff00;">yellow</span><span style="background-color:transparent;"> and </span><span style="background-color: rgb(183, 225, 205);">green</span></p></b>'), [['text', 'plain ==yellow== and ==green==', 0]]);
eq('backgrounds that are not highlights stay plain', one('<p><span style="background-color:#ffffff">w</span> <span style="background-color:#f4f4f2">g</span> <span style="background:#1e1e1e">d</span> <span style="background-color:rgba(255,255,0,0)">t</span> <span style="background-color: yellow">y</span></p>'), [['text', 'w g d t ==y==', 0]]);
// ---- choosing between text/plain and text/html ----
const kind = (plain: string, h: string | null, atStart = true) => {
  const c = choosePaste(plain, h === null ? null : domToBlocks(parse(h)), atStart);
  return c.kind === 'blocks' ? `blocks:${c.from}` : c.kind === 'inline' ? `inline:${c.text}` : 'native';
};
eq('jira: html beats flat plain text', kind(fx('jira.txt'), fx('jira.html')), 'blocks:html');
eq('claude: markdown plain ties html → markdown', kind(fx('claude.md'), fx('claude.html')), 'blocks:markdown');
eq('plain markdown only', kind('# T\n- a', null), 'blocks:markdown');
const langOf = (h: string) => domToBlocks(parse(h)).map((b) => b.lang ?? '');
eq('<pre><code class="language-ts"> → TypeScript', langOf('<pre><code class="language-ts">let a = 1;</code></pre>'), ['ts']);
eq('highlight.js / lang- / class on the <pre>', [
  ...langOf('<pre><code class="hljs language-javascript">x</code></pre>'),
  ...langOf('<pre class="lang-java"><code>x</code></pre>'),
  ...langOf('<pre><code class="language-sql">x</code></pre>'),
  ...langOf('<pre><code class="language-python">x</code></pre>'),
  ...langOf('<pre><code>x</code></pre>'),
], ['js', 'java', 'sql', '', '']);
eq('this app\'s copied HTML round-trips the language', domToBlocks(parse('<pre><code class="language-html">&lt;p&gt;a&lt;/p&gt;</code></pre>')), [{ type: 'code', text: '<p>a</p>', indent: 0, lang: 'html' }]);
eq('one plain word', kind('hello', null), 'native');
eq('one word from a page (html, no formatting)', kind('hello', '<span style="color:red">hello</span>'), 'native');
eq('bold link from a page → inline markdown', kind('see docs', '<a href="https://x.y">see <b>docs</b></a>'), 'inline:[see **docs**](https://x.y)');
eq('highlighted word from a page → inline markdown', kind('a hi b', '<p>a <mark>hi</mark> b</p>', false), 'inline:a ==hi== b');
eq('heading mid-sentence → inline',kind('Title', '<h2>Title</h2>', false), 'native');
eq('heading at start → block', kind('Title', '<h2>Title</h2>', true), 'blocks:html');
eq('code editor html (lines as divs) → markdown lines', kind('a\nb', '<div><div><span>a</span></div><div><span>b</span></div></div>'), 'blocks:markdown');

// ---- markdown pipe tables ----
eq('md table', simple(parseMarkdown('| a | b |\n| :-- | --: |\n| 1 | 2 \\| 3 |\nafter')), [['table', '', 0, [['a', 'b'], ['1', '2 | 3']], true], ['text', 'after', 0]]);
eq('pipe line without separator stays text', simple(parseMarkdown('a | b\n---')), [['text', 'a | b', 0], ['divider', '', 0]]);

// ---- pasting into a table cell ----
eq('tsv', parseTsv('a\tb\n1\t2\n'), [['a', 'b'], ['1', '2']]);
eq('tsv ragged + quoted newline/tab', parseTsv('x\t"two\nlines"\t"q ""t"""\ny\n"a\tb"\t'), [['x', 'two\nlines', 'q "t"'], ['y', '', ''], ['a\tb', '', '']]);
eq('tsv empty cells', parseTsv('\t\tc'), [['', '', 'c']]);
eq('no tabs → no tsv', parseTsv('a\nb'), null);
const grid = (plain: string, h: string | null = null) => pastedGrid(plain, h === null ? null : domToBlocks(parse(h)));
eq('grid: spreadsheet', grid('a\tb\nc\td'), [['a', 'b'], ['c', 'd']]);
eq('grid: markdown table (header row included)', grid('| H | I |\n| --- | --- |\n| 1 | **2** |'), [['H', 'I'], ['1', '**2**']]);
eq('grid: html table keeps links', grid('A\tB', '<table><tr><td><a href="https://x.org">A</a></td><td>B</td></tr></table>'), [['[A](https://x.org)', 'B']]);
eq('grid: multi-line text stays in the cell', grid('line one\nline two'), null);
eq('grid: single value', grid('42'), null);
eq('grid: single tsv cell', grid('42\n'), null);
eq('grid: html with more than a table → not a grid', grid('t\nA', '<p>t</p><table><tr><td>A</td><td>B</td></tr></table>'), null);
eq('copied page link (deep link) pastes back as page: link', domToBlocks(parse('<p>see <a href="notesapp://page/p1" title="Home">Home</a></p>')).map((b) => b.text), ['see [Home](page:p1)']);
eq('grid: copied table keeps page links', grid('Home', '<table><tr><td><a href="notesapp://page/p1">Home</a></td><td>B</td></tr></table>'), [['[Home](page:p1)', 'B']]);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
