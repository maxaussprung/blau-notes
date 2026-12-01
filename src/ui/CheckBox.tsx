import React from 'react';
import { View } from 'react-native';

/**
 * A drawn ✓ (two strokes of a rotated box) instead of the font glyph, which looks dated and
 * differs per platform. Sized to its box.
 */
export function CheckMark({ size, color }: { size: number; color: string }) {
  const stroke = Math.max(1.5, Math.round(size / 9 * 2) / 2);
  return (
    <View
      style={{
        width: size * 0.3,
        height: size * 0.55,
        borderRightWidth: stroke,
        borderBottomWidth: stroke,
        borderColor: color,
        borderBottomRightRadius: 1,
        marginTop: -size * 0.1,
        transform: [{ rotate: '45deg' }],
      }}
    />
  );
}

/** Square (normal) or round (space, selection) checkbox: outline when open, filled with a ✓ when done. */
export function CheckBox({
  checked,
  round,
  size = 18,
  color,
  ring,
  mark,
}: {
  checked: boolean;
  round?: boolean;
  size?: number;
  /** Fill and ring when checked. */
  color: string;
  /** Ring when not checked (defaults to `color`). */
  ring?: string;
  /** Colour of the ✓. */
  mark: string;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : 4,
        borderWidth: checked ? 0 : 1.5,
        borderColor: ring ?? color,
        backgroundColor: checked ? color : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {checked && <CheckMark size={size} color={mark} />}
    </View>
  );
}
