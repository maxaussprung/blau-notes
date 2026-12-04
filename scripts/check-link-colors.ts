/** Checks contrast and the space colours as link text (src/ui/contrast.ts, src/ui/spaceColors.ts). */
import { contrastRatio, minContrast, readableText, withAlpha } from '../src/ui/contrast.ts';
import { pageLinkColors, resolveSpaceTextColor, SPACE_COLOR_IDS, SPACE_COLORS, SPACE_TEXT_COLORS, textBackgrounds } from '../src/ui/spaceColors.ts';
import { themes } from '../src/ui/theme.ts';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};
const r2 = (n: number) => Math.round(n * 100) / 100;

// contrast
eq('black on white is 21:1', r2(contrastRatio('#000000', '#ffffff')), 21);
eq('same colour is 1:1', r2(contrastRatio('#2073d2', '#2073d2')), 1);
eq('symmetric', r2(contrastRatio('#2073d2', '#ffffff')), r2(contrastRatio('#ffffff', '#2073d2')));
eq('accent on white (theme note says 4.7)', r2(contrastRatio('#2073d2', '#ffffff')), 4.73);
eq('minContrast takes the worst background', r2(minContrast('#2073d2', ['#ffffff', '#fff3a3'])), 4.19);

// readable variants
eq('readable colour unchanged', readableText('#096d31', ['#ffffff'], false), '#096d31');
const darker = readableText('#2073d2', ['#ffffff', '#fff3a3'], false);
eq('light: darker variant passes on all', minContrast(darker, ['#ffffff', '#fff3a3']) >= 4.5, true);
eq('light: variant is darker', contrastRatio(darker, '#000000') < contrastRatio('#2073d2', '#000000'), true);
eq('light: just enough (one step less would fail)', minContrast(darker, ['#ffffff', '#fff3a3']) < 4.8, true);
const lighter = readableText('#529cca', ['#191919', '#4f4316'], true);
eq('dark: lighter variant passes on all', minContrast(lighter, ['#191919', '#4f4316']) >= 4.5, true);
eq('dark: variant is lighter', contrastRatio(lighter, '#ffffff') < contrastRatio('#529cca', '#ffffff'), true);
eq('withAlpha', withAlpha('#2073d2', 0.5), '#2073d280');

// every space colour as text, both themes, on every background text sits on
for (const mode of ['light', 'dark'] as const) {
  const bgs = textBackgrounds(themes[mode]);
  for (const id of SPACE_COLOR_IDS) {
    const text = SPACE_TEXT_COLORS[id][mode];
    const fill = SPACE_COLORS[id][mode];
    const ok = minContrast(text, bgs) >= 4.5;
    const note = text === fill ? 'fill colour' : `variant of ${fill} (fill ${r2(minContrast(fill, bgs))}:1)`;
    eq(`${mode} ${id}: ${text} ≥ 4.5:1 on all text backgrounds (${r2(minContrast(text, bgs))}:1, ${note})`, ok, true);
  }
}
eq('the eight stay distinct as text (light)', new Set(SPACE_COLOR_IDS.map((id) => SPACE_TEXT_COLORS[id].light)).size, 8);
eq('the eight stay distinct as text (dark)', new Set(SPACE_COLOR_IDS.map((id) => SPACE_TEXT_COLORS[id].dark)).size, 8);
eq('unknown / missing colour falls back to blue', [resolveSpaceTextColor(undefined, false), resolveSpaceTextColor('nope', true)], [
  SPACE_TEXT_COLORS.blue.light, SPACE_TEXT_COLORS.blue.dark,
]);

// picking the colours for a link state
const t = themes.light;
eq('live link: space colour, lighter underline', pageLinkColors('live', '#123456', t), { text: '#123456', underline: '#12345673', icon: '#123456' });
eq('trashed link: muted, no space colour', pageLinkColors('trashed', '#123456', t), { text: t.muted, underline: t.border, icon: t.muted });
eq('deleted page: grey', pageLinkColors('missing', '#123456', t), { text: t.faint, underline: t.faint, icon: t.faint });

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
