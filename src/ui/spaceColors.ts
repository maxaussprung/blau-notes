import { useColorScheme } from 'react-native';
import { useCell } from 'tinybase/ui-react';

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
export const DEFAULT_SPACE_COLOR: SpaceColor = 'blue';

export function resolveSpaceColor(color: unknown, dark: boolean): string {
  const c = SPACE_COLORS[(color as SpaceColor) ?? DEFAULT_SPACE_COLOR] ?? SPACE_COLORS[DEFAULT_SPACE_COLOR];
  return dark ? c.dark : c.light;
}

/** Display color of a space (reactive). */
export function useSpaceColor(spaceId: string | undefined): string {
  const dark = useColorScheme() === 'dark';
  const color = useCell('spaces', spaceId ?? '__none__', 'color');
  return resolveSpaceColor(color, dark);
}

/** Display color of the space a page belongs to (reactive). */
export function usePageSpaceColor(pageId: string | undefined): string {
  const spaceId = useCell('pages', pageId ?? '__none__', 'spaceId') as string | undefined;
  return useSpaceColor(spaceId);
}
