import { useColorScheme } from 'react-native';
import { useCell } from 'tinybase/ui-react';
import { readableText, withAlpha } from './contrast';
import { Theme, themes } from './theme';

/**
 * Each space gets one of these. Picked so that the letter/✓ on the colour (onSpace) is ≥4.5:1, the colour is
 * ≥3:1 on the page and sidebar, and the eight stay apart for normal and colour-blind vision.
 * Ids are stored in spaces – rename labels freely, never ids.
 */
export const SPACE_COLORS = {
  blue: { light: '#2073d2', dark: '#529cca', label: 'Blue' },
  purple: { light: '#7543a5', dark: '#ba93e7', label: 'Purple' },
  green: { light: '#096d31', dark: '#7fd592', label: 'Green' },
  orange: { light: '#b35d0c', dark: '#fdb07b', label: 'Orange' },
  pink: { light: '#962a67', dark: '#f495c3', label: 'Pink' },
  red: { light: '#ad3731', dark: '#e27e73', label: 'Red' },
  teal: { light: '#0e8186', dark: '#1cc5cd', label: 'Teal' },
  yellow: { light: '#745a07', dark: '#bf9930', label: 'Gold' },
} as const;

export type SpaceColor = keyof typeof SPACE_COLORS;
export const SPACE_COLOR_IDS = Object.keys(SPACE_COLORS) as SpaceColor[];
const DEFAULT_SPACE_COLOR: SpaceColor = 'blue';

export function resolveSpaceColor(color: unknown, dark: boolean): string {
  const c = SPACE_COLORS[(color as SpaceColor) ?? DEFAULT_SPACE_COLOR] ?? SPACE_COLORS[DEFAULT_SPACE_COLOR];
  return dark ? c.dark : c.light;
}

/** Every background a block's text (and so a page link) can sit on: page, table header, hover, highlight, card, selection. */
export const textBackgrounds = (t: Theme) => [t.bg, t.sidebar, t.hover, t.highlight, t.card, t.accentSoft];

/**
 * The space colours as text (page links): the fill colour where it is readable (≥4.5:1) on every text background
 * of the theme, else a darker (light theme) / lighter (dark theme) variant of it. Fills (dots, to-dos) keep
 * `SPACE_COLORS`.
 */
export const SPACE_TEXT_COLORS = Object.fromEntries(
  SPACE_COLOR_IDS.map((id) => [
    id,
    {
      light: readableText(SPACE_COLORS[id].light, textBackgrounds(themes.light), false),
      dark: readableText(SPACE_COLORS[id].dark, textBackgrounds(themes.dark), true),
    },
  ]),
) as Record<SpaceColor, { light: string; dark: string }>;

export function resolveSpaceTextColor(color: unknown, dark: boolean): string {
  const c = SPACE_TEXT_COLORS[(color as SpaceColor) ?? DEFAULT_SPACE_COLOR] ?? SPACE_TEXT_COLORS[DEFAULT_SPACE_COLOR];
  return dark ? c.dark : c.light;
}

/**
 * How a page link is drawn: a live page in its space's text colour (text and icon, the underline lighter); a page
 * in the Trash muted and struck through, without a space colour; a deleted page grey ("Deleted page").
 */
export function pageLinkColors(
  state: 'live' | 'trashed' | 'missing',
  spaceText: string,
  t: Theme,
): { text: string; underline: string; icon: string } {
  if (state === 'live') return { text: spaceText, underline: withAlpha(spaceText, 0.45), icon: spaceText };
  if (state === 'trashed') return { text: t.muted, underline: t.border, icon: t.muted };
  return { text: t.faint, underline: t.faint, icon: t.faint };
}

/** Display color of a space (reactive). */
export function useSpaceColor(spaceId: string | undefined): string {
  const dark = useColorScheme() === 'dark';
  const color = useCell('spaces', spaceId ?? '__none__', 'color');
  return resolveSpaceColor(color, dark);
}

/** Text colour (page links, the link picker's paths) of a space (reactive). */
export function useSpaceTextColor(spaceId: string | undefined): string {
  const dark = useColorScheme() === 'dark';
  const color = useCell('spaces', spaceId ?? '__none__', 'color');
  return resolveSpaceTextColor(color, dark);
}

/**
 * The colour id of the space a page belongs to (reactive). Two cell listeners – the page's `spaceId` and that
 * space's `color` – which fire only when one of those two cells changes.
 */
function usePageSpaceColorId(pageId: string | undefined): unknown {
  const spaceId = useCell('pages', pageId ?? '__none__', 'spaceId') as string | undefined;
  return useCell('spaces', spaceId ?? '__none__', 'color');
}

/** Display color of the space a page belongs to (reactive). */
export function usePageSpaceColor(pageId: string | undefined): string {
  const dark = useColorScheme() === 'dark';
  return resolveSpaceColor(usePageSpaceColorId(pageId), dark);
}

/** Text colour (page links) of the space a page belongs to (reactive). */
export function usePageSpaceTextColor(pageId: string | undefined): string {
  const dark = useColorScheme() === 'dark';
  return resolveSpaceTextColor(usePageSpaceColorId(pageId), dark);
}
