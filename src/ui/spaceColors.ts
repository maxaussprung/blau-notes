import { useColorScheme } from 'react-native';
import { useCell } from 'tinybase/ui-react';

/** Each space gets one of these. Light/dark variants keep contrast in both themes. */
export const SPACE_COLORS = {
  blue: { light: '#2383e2', dark: '#529cca', label: 'Blue' },
  purple: { light: '#9065b0', dark: '#9a6dd7', label: 'Purple' },
  green: { light: '#448361', dark: '#4dab9a', label: 'Green' },
  orange: { light: '#d9730d', dark: '#ffa344', label: 'Orange' },
  pink: { light: '#c14c8a', dark: '#e255a1', label: 'Pink' },
  red: { light: '#d44c47', dark: '#ff7369', label: 'Red' },
  teal: { light: '#0f7b8a', dark: '#2eaadc', label: 'Teal' },
  yellow: { light: '#b8860b', dark: '#ffdc49', label: 'Yellow' },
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
