import { looksLikeMarkdownTable, parseMarkdownTable, tableToMarkdown } from '../src/lib/markdownTable.ts';
let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};

eq('basic', parseMarkdownTable('| A | B |\n| --- | :-: |\n| 1 | 2 |'), { rows: [['A', 'B'], ['1', '2']], header: true });
eq('no outer pipes, ragged rows padded', parseMarkdownTable('a | b\n---|---\n1 |\n1 | 2 | 3'), { rows: [['a', 'b', ''], ['1', '', ''], ['1', '2', '3']], header: true });
eq('escaped pipe + <br>', parseMarkdownTable('| x |\n|---|\n| a \\| b<br>c |'), { rows: [['x'], ['a | b\nc']], header: true });
eq('empty header line → no header', parseMarkdownTable('|  |  |\n|---|---|\n| a | b |'), { rows: [['a', 'b']], header: false });
eq('not a table', [parseMarkdownTable('a | b\nc | d'), looksLikeMarkdownTable('- a\n- b'), looksLikeMarkdownTable('| a |\n|---|')], [null, false, true]);
eq('header only', parseMarkdownTable('| a | b |\n|---|---|'), { rows: [['a', 'b']], header: true });
const rows = [['Name', 'Note'], ['**bold**', 'a|b\nline 2'], ['', '`x`']];
eq('round trip with header', parseMarkdownTable(tableToMarkdown(rows, true)), { rows, header: true });
eq('round trip without header', parseMarkdownTable(tableToMarkdown(rows, false)), { rows, header: false });
eq('markdown output', tableToMarkdown([['A', 'B'], ['1', '2']], true), '| A | B |\n| --- | --- |\n| 1 | 2 |');
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
