/** Checks the inline Markdown parser (src/lib/inlineMarkdown.ts), format toggling (src/lib/inlineFormat.ts) and safe link hrefs. */
import { activeFormats, formatForKey, toggleFormat, type FormatKind } from '../src/lib/inlineFormat.ts';
import { formatSpans, type Inline, parseInline } from '../src/lib/inlineMarkdown.ts';
import { inlineHtml, safeHref } from '../src/lib/links.ts';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};

/** Compact HTML-ish rendering of the tree: <b>, <i>, <s>, <code>, <a href>, <auto href>. */
const show = (ns: Inline[]): string =>
  ns
    .map((n) => {
      switch (n.t) {
        case 'text': return n.v;
        case 'code': return `<code>${n.v}</code>`;
        case 'bold': return `<b>${show(n.c)}</b>`;
        case 'italic': return `<i>${show(n.c)}</i>`;
        case 'strike': return `<s>${show(n.c)}</s>`;
        case 'highlight': return `<mark>${show(n.c)}</mark>`;
        case 'link': return `<${n.auto ? 'auto' : 'a'} ${n.href}>${show(n.c)}</${n.auto ? 'auto' : 'a'}>`;
      }
    })
    .join('');
const md = (src: string, want: string) => eq(JSON.stringify(src), show(parseInline(src)), want);

// basics
md('plain text', 'plain text');
md('**b** *i* `c` ~~s~~ __b2__ _i2_', '<b>b</b> <i>i</i> <code>c</code> <s>s</s> <b>b2</b> <i>i2</i>');
md('', '');

// nesting
md('***a***', '<i><b>a</b></i>');
md('**bold *and italic* inside**', '<b>bold <i>and italic</i> inside</b>');
md('*italic **and bold** inside*', '<i>italic <b>and bold</b> inside</i>');
md('~~struck **bold**~~', '<s>struck <b>bold</b></s>');
md('**[^](https://x.org/a)**', '<b><a https://x.org/a>^</a></b>');
md('*[Bandcamp](https://b.bandcamp.com)*', '<i><a https://b.bandcamp.com>Bandcamp</a></i>');
md('[*The Beatles* (album)](https://en.wikipedia.org/wiki/The_Beatles_(album))', '<a https://en.wikipedia.org/wiki/The_Beatles_(album)><i>The Beatles</i> (album)</a>');
md('[**bold** link](https://x.org)', '<a https://x.org><b>bold</b> link</a>');

// underscores
md('snake_case_name stays', 'snake_case_name stays');
md('David_Bowie and _real italic_', 'David_Bowie and <i>real italic</i>');
md('[David Bowie](https://en.wikipedia.org/wiki/David_Bowie)', '<a https://en.wikipedia.org/wiki/David_Bowie>David Bowie</a>');
md('see https://en.wikipedia.org/wiki/David_Bowie_(album) _x_', 'see <auto https://en.wikipedia.org/wiki/David_Bowie_(album)>https://en.wikipedia.org/wiki/David_Bowie_(album)</auto> <i>x</i>');
md('foo*bar*baz', 'foo<i>bar</i>baz');
md('foo__bar__baz', 'foo__bar__baz');
md('2 * 3 * 4', '2 * 3 * 4');
md('a ** b', 'a ** b');

// brackets
md('[[11]](https://en.wikipedia.org/wiki/The_Brobecks#cite_note-WA-13)', '<a https://en.wikipedia.org/wiki/The_Brobecks#cite_note-WA-13>[11]</a>');
md('text.[[1]](https://x.org/#c1)[[2]](https://x.org/#c2)', 'text.<a https://x.org/#c1>[1]</a><a https://x.org/#c2>[2]</a>');
md('[a [b] c](https://x.org)', '<a https://x.org>a [b] c</a>');
md('[not a link] (x)', '[not a link] (x)');
md('[a](https://x.org "Title")', '<a https://x.org>a</a>');
md('[a](<https://x.org/a b>)', '<a https://x.org/a b>a</a>');
md('[outer [inner](https://i.org)](https://o.org)', '[outer <a https://i.org>inner</a>](<auto https://o.org>https://o.org</auto>)');
md('[https://x.org](https://x.org)', '<a https://x.org>https://x.org</a>');
md('unclosed [bracket', 'unclosed [bracket');
md('[[Page]] text', '[[Page]] text');

// code
md('`a*b*c` *d*', '<code>a*b*c</code> <i>d</i>');
md('``code with ` tick``', '<code>code with ` tick</code>');
md('`unclosed *x*', '`unclosed <i>x</i>');
md('*not `code* here`', '*not <code>code* here</code>');

// escapes
md('\\*not italic\\*', '*not italic*');
md('\\[x\\](y)', '[x](y)');
md('C:\\Users\\max', 'C:\\Users\\max');
md('a\\_b\\_c', 'a_b_c');

// strike
md('~one~ ~~two~~ ~~~three~~~', '~one~ <s>two</s> ~~~three~~~');

// autolinks
md('www.example.org', '<auto https://www.example.org>www.example.org</auto>');
md('see https://x.org/a_b_c.', 'see <auto https://x.org/a_b_c>https://x.org/a_b_c</auto>.');
md('**https://x.org**', '<b><auto https://x.org>https://x.org</auto></b>');
md('<https://x.org/p>', '<auto https://x.org/p>https://x.org/p</auto>');
md('<mailto:a@b.c>', '<auto mailto:a@b.c>mailto:a@b.c</auto>');
md('mail a@www.b.com', 'mail a@www.b.com');
md('page link [Home](page:p1)', 'page link <a page:p1>Home</a>');

// highlight
md('==hi== and ==two words==', '<mark>hi</mark> and <mark>two words</mark>');
md('==**bold** in mark==', '<mark><b>bold</b> in mark</mark>');
md('**bold ==mark== bold**', '<b>bold <mark>mark</mark> bold</b>');
md('*==a==*', '<i><mark>a</mark></i>');
md('==[link](https://x.org)==', '<mark><a https://x.org>link</a></mark>');
md('[==marked== link](https://x.org)', '<a https://x.org><mark>marked</mark> link</a>');
md('==~~both~~==', '<mark><s>both</s></mark>');
md('`==code==` ==x==', '<code>==code==</code> <mark>x</mark>');
md('a == b == c', 'a == b == c');
md('x === y', 'x === y');
md('=single= ===triple===', '=single= ===triple===');
md('\\==not marked\\==', '==not marked==');
md('==unclosed', '==unclosed');
md('foo==bar==baz', 'foo<mark>bar</mark>baz');
md('==a\nb==', '<mark>a\nb</mark>');

// source positions of formatted runs
eq('spans', formatSpans('a **b** ==c== `d` [e](https://x.org)').sort((x, y) => x.open[0] - y.open[0]).map((s) => [s.kind, s.open, s.close]), [
  ['bold', [2, 4], [5, 7]], ['highlight', [8, 10], [11, 13]], ['code', [14, 15], [16, 17]], ['link', [18, 19], [20, 36]],
]);
eq('spans ***', formatSpans('***x***').map((s) => [s.kind, s.open, s.close]), [['bold', [1, 3], [4, 6]], ['italic', [0, 1], [6, 7]]]);

// toggling formats: [ ] marks the selection before and after
const sel = (s: string): [string, number, number] => [s.replace('[', '').replace(']', ''), s.indexOf('['), s.indexOf(']') - 1];
const mark = (r: { text: string; start: number; end: number }) => r.text.slice(0, r.start) + '[' + r.text.slice(r.start, r.end) + ']' + r.text.slice(r.end);
const tog = (src: string, kind: FormatKind, want: string) => {
  const [t, a, b] = sel(src);
  eq(`toggle ${kind} ${src}`, mark(toggleFormat(t, a, b, kind)), want);
};
const act = (src: string, want: FormatKind[]) => {
  const [t, a, b] = sel(src);
  eq(`active ${src}`, activeFormats(t, a, b), want);
};
tog('a [word] b', 'bold', 'a **[word]** b');
tog('a **[word]** b', 'bold', 'a [word] b');
tog('a [**word**] b', 'bold', 'a [word] b');
tog('a [word ]b', 'bold', 'a **[word]** b');
tog('a [word] b', 'italic', 'a *[word]* b');
tog('a [word] b', 'strike', 'a ~~[word]~~ b');
tog('a [word] b', 'highlight', 'a ==[word]== b');
tog('a ==[word]== b', 'highlight', 'a [word] b');
tog('a [word] b', 'code', 'a `[word]` b');
tog('a [x`y] b', 'code', 'a ``[x`y]`` b');
tog('a [`x] b', 'code', 'a `` [`x] `` b');
tog('**hello [world]**', 'bold', '**hello** [world]');
tog('**he[ll]o**', 'bold', '**he**[ll]**o**');
tog('**[word]**', 'italic', '***[word]***');
tog('***[word]***', 'italic', '**[word]**');
tog('***[word]***', 'bold', '*[word]*');
tog('__[word]__', 'bold', '[word]');
tog('[a **b** c]', 'bold', '**[a b c]**');
tog('**a[b** c]', 'highlight', '==[**ab** c]==');
tog('[a **b] c**', 'highlight', '==[a **b c**]==');
tog('a `c[od]e` b', 'highlight', 'a ==[`code`]== b');
tog('[a `x` b]', 'code', '`[a x b]`');
tog('==a [b] c==', 'highlight', '==a== [b] ==c==');
tog('a[]b', 'bold', 'a**[]**b');
tog('a[]b', 'code', 'a`[]`b');
act('a **[word]** b', ['bold']);
act('a [**word**] b', ['bold']);
act('***[w]***', ['bold', 'italic']);
act('==**[w]**==', ['bold', 'highlight']);
act('**a** [b]', []);
act('[**a** b]', []);
act('~~a [b] `c`~~', ['strike']);
act('`[c]`', ['code']);
// selections given by index (the text has brackets of its own)
const togAt = (name: string, t: string, a: number, b: number, kind: FormatKind, want: string, ws: number, we: number) =>
  eq(name, toggleFormat(t, a, b, kind), { text: want, start: ws, end: we });
togAt('bold over a whole link', 'see [x](https://x.org) y', 0, 22, 'bold', '**see [x](https://x.org)** y', 2, 24);
togAt('bold cutting into a link grows over it', 'see [x](https://x.org) y', 0, 10, 'bold', '**see [x](https://x.org)** y', 2, 24);
togAt('only spaces: unchanged', '   x', 0, 2, 'bold', '   x', 0, 2);

// format keys: ⌘ on Apple, Ctrl elsewhere
eq('format keys apple', [
  formatForKey({ key: 'b', metaKey: true }, true), formatForKey({ key: 'i', metaKey: true }, true), formatForKey({ key: 'e', metaKey: true }, true),
  formatForKey({ key: 'X', metaKey: true, shiftKey: true }, true), formatForKey({ key: 'h', metaKey: true, shiftKey: true }, true),
  formatForKey({ key: 'b', ctrlKey: true }, true), formatForKey({ key: 'h', metaKey: true }, true), formatForKey({ key: 'I', metaKey: true, shiftKey: true }, true),
  formatForKey({ key: '∫', code: 'KeyB', metaKey: true, altKey: true }, true),
], ['bold', 'italic', 'code', 'strike', 'highlight', null, null, null, null]);
eq('format keys other', [
  formatForKey({ key: 'b', ctrlKey: true }, false), formatForKey({ key: 'H', ctrlKey: true, shiftKey: true }, false), formatForKey({ key: 'b', metaKey: true }, false),
  formatForKey({ key: 'и', code: 'KeyB', ctrlKey: true }, false),
], ['bold', 'highlight', null, 'bold']);

// HTML for other apps (copy)
const url = (id: string) => `https://n.org/page/${id}`;
eq('html: highlight → mark', inlineHtml('a ==b **c**== d', url), 'a <mark>b <strong>c</strong></mark> d');
eq('html: nesting and escapes', inlineHtml('*i* ~~s~~ `<x>` \\==no== _u_ snake_case', url), '<em>i</em> <s>s</s> <code>&lt;x&gt;</code> ==no== <em>u</em> snake_case');
eq('html: unsafe link is text, autolink is a link', inlineHtml('[x](javascript:alert(1)) <https://y.org>', url), 'x <a href="https://y.org">https://y.org</a>');
eq('html: line breaks', inlineHtml('a\n==b==', url), 'a<br><mark>b</mark>');

// newlines
md('line *one*\nline **two**', 'line <i>one</i>\nline <b>two</b>');

// safe hrefs
eq('safeHref allowed', ['https://x.org', 'http://x.org', 'mailto:a@b.c', 'tel:+4912', 'www.x.org', 'HTTPS://X.ORG'].map(safeHref), [
  'https://x.org', 'http://x.org', 'mailto:a@b.c', 'tel:+4912', 'https://www.x.org', 'HTTPS://X.ORG',
]);
eq('safeHref blocked', ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:x', '\u0001javascript:x', 'data:text/html,<b>', 'vbscript:msgbox', 'file:///etc/passwd', '/wiki/Foo', '#cite', '', 'page:p1'].map(safeHref), [
  null, null, null, null, null, null, null, null, null, null, null, null, null,
]);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
