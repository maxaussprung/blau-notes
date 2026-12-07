/**
 * How block text is drawn (src/lib/markdown.tsx), rendered with React's server renderer on stand-in Text / View
 * (scripts/model-test/hooks.mjs): formatting nests; web links open only for safe schemes (javascript: etc. stay
 * plain text); page links show the target's current title, "Deleted page" when it is gone, struck through when
 * trashed, and open by tap or Enter / Space; the page mark is centred on capital letters on web and iOS.
 *
 *   npm run test:inlinerender
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMergeableStore } from 'tinybase';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { InlineMarkdown } from '@/lib/markdown';
import { themes } from '@/ui/theme';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
const g = globalThis as any;
const theme = themes.light;

// Text → <span> with its style and role written out, so the markup shows what the person sees.
type Props = { children?: ReactNode; style?: any; accessibilityRole?: string; onPress?: () => void; onKeyDown?: (e: any) => void };
let texts: Props[] = [];
const css = (style: any) => {
  const s = Object.assign({}, ...[style].flat().filter(Boolean));
  const keep = ['fontWeight', 'fontStyle', 'textDecorationLine', 'backgroundColor', 'color', 'fontFamily'];
  return keep.filter((k) => s[k] !== undefined).map((k) => `${k}:${s[k]}`).join(';');
};
const opened: string[] = [];
g.__rn = {
  Text: (p: Props) => {
    texts.push(p);
    return createElement('span', { 'data-style': css(p.style) || undefined, role: p.accessibilityRole }, p.children);
  },
  View: (p: { children?: ReactNode; style?: any }) => createElement('i', { 'data-drop': p.style?.transform?.[0]?.translateY }, p.children),
  openURL: (u: string) => void opened.push(u),
};
const render = (text: string, style?: object) => {
  texts = [];
  return renderToStaticMarkup(createElement(InlineMarkdown, { text, theme, style }));
};
const strip = (html: string) => html.replace(/<[^>]+>/g, '');

eq('plain text', strip(render('hello')), 'hello');
{
  const html = render('**bold _both_** ~~gone~~ ==mark== `x<y`');
  eq('formatting nests', html.replace(/;fontFamily:[^"]*/, ''),
    `<span><span data-style="fontWeight:700">bold <span data-style="fontStyle:italic">both</span></span> <span data-style="textDecorationLine:line-through">gone</span> <span data-style="backgroundColor:${theme.highlight}">mark</span> <span data-style="backgroundColor:${theme.codeBg};color:${theme.danger}">x&lt;y</span></span>`);
}

// ---------- web links ----------

const link = (md: string) => {
  render(md);
  return texts.find((t) => t.accessibilityRole === 'link');
};
{
  const html = render('see [the docs](https://example.com/docs)');
  eq('web link: a link in the link colour, underlined', html.includes(`role="link"`) && html.includes(`color:${theme.accent}`) && strip(html) === 'see the docs', true);
  link('[the docs](https://example.com/docs)')!.onPress!();
  eq('web link: tapping opens it', opened.splice(0), ['https://example.com/docs']);
}
eq('bare URL: shown as itself and opens', [strip(render('go to https://example.com now')), !!link('https://example.com')], ['go to https://example.com now', true]);
for (const bad of ['[click](javascript:alert(1))', '[x](data:text/html,hi)', '[x](relative/path)', '[x](JaVaScRiPt:alert(1))']) {
  const html = render(bad);
  eq(`unsafe link ${bad}: plain text, nothing to press`, [html.includes('role="link"'), texts.some((t) => t.onPress)], [false, false]);
}
{
  const l = link('[mail](mailto:me@example.com)')!;
  const key = (k: string, mods: object = {}) => {
    let prevented = false;
    l.onKeyDown!({ key: k, ...mods, preventDefault: () => (prevented = true), stopPropagation() {} });
    return prevented;
  };
  eq('web link: Enter and Space open it', [key('Enter'), key(' '), opened.splice(0)], [true, true, ['mailto:me@example.com', 'mailto:me@example.com']]);
  eq('web link: other keys and modified Enter don’t', [key('a'), key('Enter', { metaKey: true }), key('Enter', { shiftKey: true }), opened.length], [false, false, false, 0]);
}
eq('a link without text shows its address', strip(render('[](https://example.com)')), 'https://example.com');

// ---------- page links ----------

store.setMergeableContent(createMergeableStore().getMergeableContent());
const { rootPageId } = M.createSpace('Home');
const sub = M.addSubpage(rootPageId, null, 'Shopping list');
const pageLink = `[old title](page:${sub.childPageId})`;
{
  const html = render(`see ${pageLink}`);
  eq('page link: the page’s current title, not the one in the text', strip(html), 'see ⁠Shopping list');
  eq('page link: underlined link', html.includes('role="link"') && html.includes('textDecorationLine:underline'), true);
  link(pageLink)!.onPress!();
  eq('page link: tapping opens the page', g.__routerPushes.splice(0), [`/page/${sub.childPageId}`]);
  let prevented = false;
  link(pageLink)!.onKeyDown!({ key: 'Enter', preventDefault: () => (prevented = true), stopPropagation() {} });
  eq('page link: Enter opens it', [prevented, g.__routerPushes.splice(0)], [true, [`/page/${sub.childPageId}`]]);
}
M.setPageTitle(sub.childPageId, 'Groceries and more');
eq('page link: follows a rename; the mark stays with the first word', render(pageLink).includes('⁠Groceries</span> and more'), true);
M.setPageTitle(sub.childPageId, '');
eq('page link: an untitled page', strip(render(pageLink)), '⁠Untitled');
M.trashBlock(sub.blockId);
eq('page link: a trashed page is struck through', render(pageLink).includes('textDecorationLine:line-through'), true);
M.deleteBlockForever(sub.blockId);
const gone = render(pageLink);
eq('page link: a deleted page says so and opens nothing', [strip(gone), gone.includes('role="link"')], ['Deleted page', false]);

// ---------- the page mark sits on the middle of capitals ----------

const other = M.addSubpage(rootPageId, null, 'Plan');
const drop = (style?: object) => Number(/data-drop="([-\d.]+)"/.exec(render(`[x](page:${other.childPageId})`, style))?.[1]);
eq('page mark: web, 16 pt', drop(), 2);
eq('page mark: web, 32 pt', drop({ fontSize: 32 }), 3.5);
g.__rn.OS = 'ios';
eq('page mark: iOS, 16 pt (TextKit’s descender)', drop(), 1);
eq('page mark: iOS, 16 pt with line height 28', drop({ fontSize: 16, lineHeight: 28 }), -3.5);
g.__rn.OS = undefined;

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
