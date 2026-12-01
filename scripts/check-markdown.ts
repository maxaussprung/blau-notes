/** Checks the inline Markdown parser (src/lib/inlineMarkdown.ts) and safe link hrefs. */
import { type Inline, parseInline } from '../src/lib/inlineMarkdown.ts';
import { safeHref } from '../src/lib/links.ts';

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
