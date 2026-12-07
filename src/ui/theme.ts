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
  onAccent: '#ffffff', // text and ✓ on accent fills
  onSpace: '#ffffff', // letter and ✓ on space-colour fills
  codeBg: '#f4f4f2',
  danger: '#c63f3b', // 4.6:1 on codeBg (inline code)
  highlight: '#fff3a3', // ==text== background: text 10.9:1, muted 4.7:1, links 4.2:1 (underlined)
  warning: '#b45500',
  star: '#f5c400', // the primary space's ★ (filled)
  starStroke: '#a87600', // its outline: 3.3:1 on active, 3.7:1 on sidebar
  overlay: 'rgba(15,15,15,0.4)',
  card: '#ffffff',
  popover: '#ffffff', // floating toolbars (selection format toolbar)
  popoverBorder: '#e3e3e0',
  popoverHover: '#efefed',
  syncSynced: '#2e9d5b',
  syncConnecting: '#be8400',
  syncOff: '#8f8f8b',
  syncRefused: '#d44c47',
  // Code block syntax colours (src/lib/codeHighlight.ts): each ≥ 4.5:1 on codeBg (npm run test:code).
  syntax: {
    comment: '#6c6b68',
    string: '#3d7a1f',
    keyword: '#a1309f',
    number: '#b45309',
    tag: '#c43c3c',
    attr: '#8a6100',
    function: '#2367b8',
    type: '#0e7a83',
  },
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
  onAccent: '#191919', // dark text on the light dark-mode blue (5.8:1)
  onSpace: '#191919',
  codeBg: '#262626',
  danger: '#ff6b66',
  highlight: '#4f4316', // muted dark yellow: text 7.8:1, muted 3.5:1, links 3.3:1 (underlined); stands out on bg
  warning: '#d97706',
  star: '#e0b000', // softer than light mode's on a dark sidebar; 6.2:1 on active, 8:1 on sidebar
  starStroke: '#e0b000',
  overlay: 'rgba(0,0,0,0.6)',
  card: '#252525',
  popover: '#303030', // lighter than code blocks and cards it may cover
  popoverBorder: '#424242',
  popoverHover: '#3c3c3c',
  syncSynced: '#2e9d5b',
  syncConnecting: '#e0a526',
  syncOff: '#a3a3a0',
  syncRefused: '#d44c47',
  syntax: {
    comment: '#9b9a97',
    string: '#9ccc72',
    keyword: '#d68ddb',
    number: '#f0a060',
    tag: '#f2827c',
    attr: '#e3c26e',
    function: '#74aef0',
    type: '#5ccfc6',
  },
};

export type Theme = typeof light;

export const themes = { light, dark };

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export const mono = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});

export const WIDE = 860;
