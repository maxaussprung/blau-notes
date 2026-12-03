import { Platform, useColorScheme } from 'react-native';

const light = {
  bg: '#ffffff',
  sidebar: '#f7f7f5',
  text: '#37352f',
  muted: '#6c6b68', // 4.6:1 on hover, 5:1 on sidebar
  faint: '#8f8f8b', // 3:1 – controls, placeholders, separators only; never for text to read
  border: '#e9e9e7',
  hover: '#efefed',
  active: '#e8e8e5',
  accent: '#2073d2', // 4.7:1 with white text / as text on bg
  accentSoft: '#e7f1fb',
  linkUnderline: '#9fc4ec', // light blue underline of links to pages
  onAccent: '#ffffff', // text and ✓ on accent fills
  onSpace: '#ffffff', // letter and ✓ on space-colour fills
  codeBg: '#f4f4f2',
  danger: '#c63f3b', // 4.6:1 on codeBg (inline code)
  warning: '#b45500',
  overlay: 'rgba(15,15,15,0.4)',
  card: '#ffffff',
  syncSynced: '#2e9d5b',
  syncConnecting: '#be8400',
  syncOff: '#8f8f8b',
  syncRefused: '#d44c47',
};

const dark: typeof light = {
  bg: '#191919',
  sidebar: '#202020',
  text: '#e6e6e4',
  muted: '#9b9a97',
  faint: '#6f6f6d',
  border: '#2f2f2f',
  hover: '#2a2a2a',
  active: '#333333',
  accent: '#529cca',
  accentSoft: '#1f3445',
  linkUnderline: '#3f6f93',
  onAccent: '#191919', // dark text on the light dark-mode blue (5.8:1)
  onSpace: '#191919',
  codeBg: '#262626',
  danger: '#ff6b66',
  warning: '#d97706',
  overlay: 'rgba(0,0,0,0.6)',
  card: '#252525',
  syncSynced: '#2e9d5b',
  syncConnecting: '#e0a526',
  syncOff: '#a3a3a0',
  syncRefused: '#d44c47',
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
