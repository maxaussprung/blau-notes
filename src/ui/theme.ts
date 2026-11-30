import { Platform, useColorScheme } from 'react-native';

const light = {
  bg: '#ffffff',
  sidebar: '#f7f7f5',
  text: '#37352f',
  muted: '#787774',
  faint: '#b4b4b0',
  border: '#e9e9e7',
  hover: '#efefed',
  active: '#e8e8e5',
  accent: '#2383e2',
  accentSoft: '#e7f1fb',
  codeBg: '#f4f4f2',
  danger: '#d44c47',
  overlay: 'rgba(15,15,15,0.4)',
  card: '#ffffff',
};

const dark: typeof light = {
  bg: '#191919',
  sidebar: '#202020',
  text: '#e6e6e4',
  muted: '#9b9a97',
  faint: '#5a5a58',
  border: '#2f2f2f',
  hover: '#2a2a2a',
  active: '#333333',
  accent: '#529cca',
  accentSoft: '#1f3445',
  codeBg: '#262626',
  danger: '#ff6b66',
  overlay: 'rgba(0,0,0,0.6)',
  card: '#252525',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export const mono = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});

export const WIDE = 860;
