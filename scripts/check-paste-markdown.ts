import { looksLikeMarkdown, parseMarkdown } from '../src/lib/pasteMarkdown.ts';
let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};
const simple = (md: string) => parseMarkdown(md).map((b) => [b.type, b.text, b.indent, ...(b.checked !== undefined ? [b.checked] : []), ...(b.image ? [b.image] : [])]);

eq('headings', simple('# A\n## B\n### C\n#### D'), [['h1','A',0],['h2','B',0],['h3','C',0],['h3','D',0]]);
eq('bullets + nesting (2 spaces)', simple('- a\n  - b\n    - c\n- d'), [['bullet','a',0],['bullet','b',1],['bullet','c',2],['bullet','d',0]]);
eq('nesting (4 spaces) + tabs', simple('* a\n    * b\n\t\t* c'), [['bullet','a',0],['bullet','b',1],['bullet','c',2]]);
eq('numbered', simple('1. one\n2) two'), [['numbered','one',0],['numbered','two',0]]);
eq('checkboxes', simple('- [ ] todo\n- [x] done\n- [X] Done'), [['todo','todo',0,false],['todo','done',0,true],['todo','Done',0,true]]);
eq('quote', simple('> wise words'), [['quote','wise words',0]]);
eq('code fence keeps lines + blanks', simple('```ts\nconst a = 1;\n\n  indented\n```\nafter'), [['code','const a = 1;\n\n  indented',0],['text','after',0]]);
eq('unclosed fence', simple('```\nx\ny'), [['code','x\ny',0]]);
eq('dividers', simple('---\n***\n___'), [['divider','',0],['divider','',0],['divider','',0]]);
eq('image', simple('![cat](https://x.org/c.png)'), [['image','cat',0,'https://x.org/c.png']]);
eq('image only for http/data', simple('![x](javascript:alert(1))'), [['text','![x](javascript:alert(1))',0]]);
eq('blank lines skipped, inline kept', simple('Hello **world**\n\n\n[link](https://a.b)'), [['text','Hello **world**',0],['text','[link](https://a.b)',0]]);
eq('CRLF', simple('# T\r\n- a\r\n'), [['h1','T',0],['bullet','a',0]]);
eq('closing hashes stripped', simple('## Title ##'), [['h2','Title',0]]);
// Hard line breaks (two spaces / backslash at the end) keep the line break inside the block (Shift+Enter).
eq('hard break: one block', simple('first  \nsecond'), [['text','first\nsecond',0]]);
eq('backslash hard break', simple('a\\\nb'), [['text','a\nb',0]]);
eq('hard break in a bullet, then a bullet', simple('- a  \n  b\n- c'), [['bullet','a\nb',0],['bullet','c',0]]);
eq('hard break before a list item: two blocks', simple('a  \n- b'), [['text','a  ',0],['bullet','b',0]]);
eq('hard break in a quote', simple('> a  \n> b'), [['quote','a\nb',0]]);
eq('hard break in a heading', simple('## a  \nb'), [['h2','a\nb',0]]);
eq('no hard break: two blocks', simple('a\nb'), [['text','a',0],['text','b',0]]);
eq('hard break, blank line: two blocks', simple('a  \n\nb'), [['text','a  ',0],['text','b',0]]);
eq('to-do with a break and a due date', parseMarkdown('- [ ] a  \nb (due 2026-12-08)'), [{ type: 'task', text: 'a\nb', indent: 0, checked: false, due: '2026-12-08' }]);
eq('looksLikeMarkdown', [looksLikeMarkdown('# Title'), looksLikeMarkdown('- x'), looksLikeMarkdown('plain words'), looksLikeMarkdown('a\nb'), looksLikeMarkdown('#hashtag')], [true, true, false, true, false]);
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
