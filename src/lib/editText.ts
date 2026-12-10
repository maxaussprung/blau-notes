/**
 * The text of a block, and the field that takes its place while it is edited, drawn on the same lines.
 *
 * A block shows a Text and becomes a TextInput while focused (src/editor/BlockRow.tsx; table cells alike). Both
 * use the same font, size and line height, but iOS draws them differently: a Text moves its glyphs up by half the
 * line's extra height (React Native's `RCTApplyBaselineOffset`: (lineHeight − font line height) / 2), the field
 * (a UITextView) does not – its glyphs sit at the bottom of each line. So on iOS the text jumped down by that much
 * when a block was tapped and back up when it was left (2.4 pt for 16 / 24 body text). The field is lifted by the
 * same amount, keeping its height. Web and Android draw both alike and keep 0.
 */
import { PixelRatio, type TextStyle } from 'react-native';
import type { BlockType } from '@/data/model';
import { mono, type Theme } from '@/ui/theme';

/** iOS font line height (ascender + descender) per point of font size: SF Pro (the system font) and Menlo. */
const IOS_LINE = { system: 1.193, Menlo: 1.164 } as const;

/** The text style of a block of `type` – unfocused and focused alike. */
export function blockTextStyle(type: BlockType, t: Theme): TextStyle {
  const base: TextStyle = { color: t.text, fontSize: 16, lineHeight: 24 };
  switch (type) {
    case 'h1':
      return { ...base, fontSize: 28, lineHeight: 36, fontWeight: '700' };
    case 'h2':
      return { ...base, fontSize: 22, lineHeight: 30, fontWeight: '600' };
    case 'h3':
      return { ...base, fontSize: 18, lineHeight: 26, fontWeight: '600' };
    case 'code':
      return { ...base, fontFamily: mono, fontSize: 14, lineHeight: 21 };
    default:
      return base;
  }
}

/**
 * How far iOS draws a TextInput's text below a Text's with the same style (pt): half the room the line height
 * leaves over the font's own line height. `fontScale` is the system text size (both grow with it).
 */
export function iosInputDrop(style: Pick<TextStyle, 'fontSize' | 'lineHeight' | 'fontFamily'>, fontScale = 1): number {
  const size = style.fontSize ?? 14;
  if (!style.lineHeight) return 0;
  const natural = size * (style.fontFamily === 'Menlo' ? IOS_LINE.Menlo : IOS_LINE.system);
  return (Math.max(0, style.lineHeight - natural) / 2) * fontScale;
}

/**
 * Position of the edit field over the hidden mirror Text that gives it its height: the whole box, without
 * padding – on iOS moved up by `iosInputDrop`, so its text sits exactly where the unfocused text was.
 */
export function editFieldStyle(style: Pick<TextStyle, 'fontSize' | 'lineHeight' | 'fontFamily'>, os: string, fontScale = 1): TextStyle {
  // On whole device pixels, as the glyphs of both are drawn (a fraction would be rounded the other way).
  const lift = os === 'ios' ? PixelRatio.roundToNearestPixel(iosInputDrop(style, fontScale)) : 0;
  return {
    position: 'absolute',
    top: lift ? -lift : 0,
    left: 0,
    right: 0,
    bottom: lift,
    padding: 0,
    margin: 0,
    textAlignVertical: 'top',
    includeFontPadding: false,
  };
}
