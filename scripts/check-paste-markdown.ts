import { codeFence, looksLikeMarkdown, parseMarkdown } from '../src/lib/pasteMarkdown.ts';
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
// `- [ ] text` is a checkbox, also with `(due …)` in its text: the text stays as it is, nothing is parsed (to-dos: `() `, /todo).
eq('checkbox with a due date stays a checkbox', parseMarkdown('- [ ] Buy milk (due 2026-12-08)'), [{ type: 'todo', text: 'Buy milk (due 2026-12-08)', indent: 0, checked: false }]);
eq('checked checkbox with a due date', parseMarkdown('- [x] paid (due 2026-12-08)'), [{ type: 'todo', text: 'paid (due 2026-12-08)', indent: 0, checked: true }]);
eq('checkbox without a due date', parseMarkdown('* [ ] plain'), [{ type: 'todo', text: 'plain', indent: 0, checked: false }]);
eq('indented checkbox with a due date', simple('- [ ] a\n  - [X] b (due 2026-12-08)'), [['todo','a',0,false],['todo','b (due 2026-12-08)',1,true]]);
eq('several checkboxes with due dates', simple('- [ ] a (due 2026-12-08)\n- [x] b (due 2027-01-31)\n- [ ] c'), [['todo','a (due 2026-12-08)',0,false],['todo','b (due 2027-01-31)',0,true],['todo','c',0,false]]);
eq('checkbox with a break and a due date', parseMarkdown('- [ ] a  \nb (due 2026-12-08)'), [{ type: 'todo', text: 'a\nb (due 2026-12-08)', indent: 0, checked: false }]);
eq('nothing pasted from Markdown is a to-do', parseMarkdown('- [ ] a (due 2026-12-08)\n+ [x] b (due 2026-12-09)\n- [ ] c  \nd (due 2026-12-10)').filter((b) => (b.type as string) === 'task' || 'due' in b), []);
eq('fence language → lang', ['```ts\nx\n```', '```JavaScript title="a.js"\nx\n```', '~~~java\nx\n~~~', '```sql\nx\n```', '```SQL\nx\n```', '```python\nx\n```', '```\nx\n```'].map((md) => parseMarkdown(md)[0].lang ?? ''), ['ts', 'js', 'java', 'sql', 'sql', '', '']);
eq('codeFence round-trips SQL', parseMarkdown(codeFence("select 'a' -- b", '', 'sql')), [{ type: 'code', text: "select 'a' -- b", indent: 0, lang: 'sql' }]);
eq('a fence with a language keeps its text', parseMarkdown('```html\n<p>a</p>\n```'), [{ type: 'code', text: '<p>a</p>', indent: 0, lang: 'html' }]);
eq('codeFence writes the language', codeFence('let a = 1;', '', 'ts'), '```ts\nlet a = 1;\n```');
eq('codeFence: no language, or a strange one, gives a bare fence', [codeFence('x'), codeFence('x', '', 'a b`c')], ['```\nx\n```', '```\nx\n```']);
eq('codeFence round-trips with its language', parseMarkdown(codeFence('a ``` b', '  ', 'java')), [{ type: 'code', text: 'a ``` b', indent: 1, lang: 'java' }]);
eq('looksLikeMarkdown', [looksLikeMarkdown('# Title'), looksLikeMarkdown('- x'), looksLikeMarkdown('plain words'), looksLikeMarkdown('a\nb'), looksLikeMarkdown('#hashtag')], [true, true, false, true, false]);
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
