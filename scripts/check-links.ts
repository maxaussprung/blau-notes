import { asLooseUrl, asUrl, inlineHtml, linkMarkdown, pageIdFromUrl, pageShareUrl, linksToPage, matchScore, pageIdOf, pageLinkIds, pageTrigger, tokenize, triggerPicker, wrapLink } from '../src/lib/links.ts';
import { parseMarkdownTable, tableToMarkdown } from '../src/lib/markdownTable.ts';
import { parseMarkdown } from '../src/lib/pasteMarkdown.ts';
let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};

// page links
eq('pageLinkIds', pageLinkIds('see [A](page:a1) and [B](page:b2), [A again](page:a1), [web](https://x.org)'), ['a1', 'b2']);
eq('linksToPage', [linksToPage('[A](page:a1)', 'a1'), linksToPage('[A](page:a12)', 'a1'), linksToPage('text (page:a1)', 'a1')], [true, false, false]);
eq('pageIdOf', [pageIdOf('page:xyz'), pageIdOf('https://x'), pageIdOf('page:')], ['xyz', undefined, undefined]);

// tokens
eq('page link token', tokenize('go [Home](page:p1)!'), [{ t: 'text', v: 'go ' }, { t: 'link', v: 'Home', href: 'page:p1' }, { t: 'text', v: '!' }]);
eq('bare URL, trailing dot not included', tokenize('see https://example.com/a_b_c.'), [
  { t: 'text', v: 'see ' }, { t: 'link', v: 'https://example.com/a_b_c', href: 'https://example.com/a_b_c', auto: true }, { t: 'text', v: '.' },
]);
eq('www. gets https', tokenize('www.example.org'), [{ t: 'link', v: 'www.example.org', href: 'https://www.example.org', auto: true }]);
eq('balanced parens kept, closing paren trimmed', tokenize('(https://en.wikipedia.org/wiki/Foo_(bar))'), [
  { t: 'text', v: '(' }, { t: 'link', v: 'https://en.wikipedia.org/wiki/Foo_(bar)', href: 'https://en.wikipedia.org/wiki/Foo_(bar)', auto: true }, { t: 'text', v: ')' },
]);
eq('bare URL stops at a markdown link', tokenize('www.a.dev.[R](page:p)x'), [
  { t: 'link', v: 'www.a.dev', href: 'https://www.a.dev', auto: true }, { t: 'text', v: '.' }, { t: 'link', v: 'R', href: 'page:p' }, { t: 'text', v: 'x' },
]);
eq('markdown link not double-linked', tokenize('[x](https://a.io)'), [{ t: 'link', v: 'x', href: 'https://a.io' }]);
eq('no link inside a word / e-mail', tokenize('mewww.x and a@www.b.com'), [{ t: 'text', v: 'mewww.x and a@www.b.com' }]);
eq('formatting still works', tokenize('**b** *i* `c`'), [
  { t: 'bold', v: 'b' }, { t: 'text', v: ' ' }, { t: 'italic', v: 'i' }, { t: 'text', v: ' ' }, { t: 'code', v: 'c' },
]);

// wrapping + URLs
eq('wrap selection', wrapLink('read this now', 5, 9, 'https://x.org'), { text: 'read [this](https://x.org) now', caret: 26 });
eq('wrap nothing selected → URL as text', wrapLink('ab', 1, 1, 'https://x.org'), { text: 'a[https://x.org](https://x.org)b', caret: 31 });
eq('label is cleaned, href escaped', linkMarkdown('a [b]\nc', 'https://x.org/a b)'), '[a b c](https://x.org/a%20b%29)');
eq('asUrl', [asUrl(' https://a.b/c '), asUrl('www.a.com'), asUrl('a.com'), asUrl('two words'), asUrl('mailto:a@b.c')], ['https://a.b/c', 'https://www.a.com', null, null, 'mailto:a@b.c']);
eq('asLooseUrl', [asLooseUrl('example.com/x'), asLooseUrl('Meeting notes'), asLooseUrl('notes.txt')], ['https://example.com/x', null, 'https://notes.txt']);

// triggers
eq('[[ trigger', pageTrigger('see [[Proj', 10), { start: 4, query: 'Proj', kind: '[[' });
eq('@ trigger', pageTrigger('hi @Getting st', 14), { start: 3, query: 'Getting st', kind: '@' });
eq('e-mail is no trigger', pageTrigger('me@home', 7), null);
eq('closed [[ is no trigger', pageTrigger('[[a]] x', 7), null);
eq('trigger only before the caret line', pageTrigger('@a\nb', 4), null);
eq('[[ may create a page and stays open', [triggerPicker('[[', 0), triggerPicker('[[', 3)], [{ create: true, open: true }, { create: true, open: true }]);
eq('@ never creates, open only while a page matches', [triggerPicker('@', 0), triggerPicker('@', 2)], [{ create: false, open: false }, { create: false, open: true }]);
eq('matchScore order', [matchScore('Projects', 'proj'), matchScore('My projects', 'proj'), matchScore('Reprojects', 'proj'), matchScore('X', 'proj')], [3, 2, 1, 0]);

// page links survive export paths
const cells = [['Link'], ['[Home](page:p1) | [W](https://w.org)']];
eq('table Markdown round trip keeps page: hrefs', parseMarkdownTable(tableToMarkdown(cells, true)), { rows: cells, header: true });
eq('pasted Markdown keeps page: links inline', parseMarkdown('- go to [Home](page:p1)').map((b) => b.text), ['go to [Home](page:p1)']);

// page links in copied HTML (other apps) and back
eq('share url: web origin', pageShareUrl('p1', 'https://notes.example.org'), 'https://notes.example.org/page/p1');
eq('share url: no / desktop origin → deep link', [pageShareUrl('p1'), pageShareUrl('p1', 'tauri://localhost'), pageShareUrl('p1', 'http://tauri.localhost')], [
  'notesapp://page/p1', 'notesapp://page/p1', 'notesapp://page/p1',
]);
eq('page id from deep link', pageIdFromUrl('notesapp://page/aB3'), 'aB3');
eq('page id from this web app only', [pageIdFromUrl('https://n.org/page/x1', 'https://n.org'), pageIdFromUrl('https://evil.org/page/x1', 'https://n.org'), pageIdFromUrl('https://n.org/page/x1')], ['x1', undefined, undefined]);
eq('page id: junk rejected', [pageIdFromUrl('notesapp://page/a/b'), pageIdFromUrl('notesapp://page/%3Cx%3E'), pageIdFromUrl('notesapp://other/a')], [undefined, undefined, undefined]);
const url = (id: string) => pageShareUrl(id, 'https://n.org');
eq('inline html: page link is an anchor', inlineHtml('see [Home](page:p1)!', url), 'see <a href="https://n.org/page/p1" title="Home (Blau Notes page)">Home</a>!');
eq('inline html: title escaped', inlineHtml('[a "b" <c>](page:p1)', () => 'notesapp://page/p1'), '<a href="notesapp://page/p1" title="a &quot;b&quot; &lt;c&gt; (Blau Notes page)">a &quot;b&quot; &lt;c&gt;</a>');
eq('inline html: web links, formatting', inlineHtml('**b** [w](https://w.org)\nx', url), '<strong>b</strong> <a href="https://w.org">w</a><br>x');
for (const o of [undefined, 'https://n.org']) {
  const href = pageShareUrl('p9', o);
  eq(`round trip ${href}`, pageIdFromUrl(href, o), 'p9');
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
