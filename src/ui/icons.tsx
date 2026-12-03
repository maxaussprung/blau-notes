import React from 'react';
import { View } from 'react-native';
import { CheckMark } from './CheckBox';

/**
 * Small line icons drawn with Views (like the ✓ in CheckBox), so they look the same on every platform and
 * font – emoji such as 🗑 or ⚙️ render flat, coloured or not at all depending on the system. Each icon
 * fills a `size`×`size` box and is drawn in `color` (usually theme `muted`).
 */
type IconProps = { size?: number; color: string };

const strokeOf = (size: number) => Math.max(1.5, Math.round((size / 10) * 2) / 2);

function Box({ size, children }: { size: number; children: React.ReactNode }) {
  return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{children}</View>;
}

/** Trash can: handle, lid and a body with a centre rib. */
export function TrashIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.34,
          height: size * 0.14,
          borderWidth: s,
          borderBottomWidth: 0,
          borderColor: color,
          borderTopLeftRadius: 1.5,
          borderTopRightRadius: 1.5,
        }}
      />
      <View style={{ width: size * 0.84, height: s, backgroundColor: color, borderRadius: s / 2 }} />
      <View
        style={{
          width: size * 0.62,
          height: size * 0.6,
          marginTop: size * 0.06,
          borderWidth: s,
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: size * 0.12,
          borderBottomRightRadius: size * 0.12,
          alignItems: 'center',
        }}
      >
        <View style={{ width: s, height: size * 0.38, marginTop: size * 0.06, backgroundColor: color, borderRadius: s / 2 }} />
      </View>
    </Box>
  );
}

/** Outlined square with a ✓. */
export function TodoIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  const box = size * 0.84;
  return (
    <Box size={size}>
      <View
        style={{
          width: box,
          height: box,
          borderWidth: s,
          borderColor: color,
          borderRadius: size * 0.2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <CheckMark size={box * 0.85} color={color} />
      </View>
    </Box>
  );
}

/** Calendar page: outline with a header band and two binder rings. */
export function CalendarIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  const ring = { position: 'absolute' as const, top: -size * 0.1, width: s, height: size * 0.22, backgroundColor: color, borderRadius: s / 2 };
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.84,
          height: size * 0.76,
          marginTop: size * 0.08,
          borderWidth: s,
          borderTopWidth: size * 0.2,
          borderColor: color,
          borderRadius: size * 0.14,
        }}
      >
        <View style={[ring, { left: size * 0.18 }]} />
        <View style={[ring, { right: size * 0.18 }]} />
      </View>
    </Box>
  );
}

/** Gear: a ring with eight teeth (four rotated bars whose middles are transparent). */
export function SettingsIcon({ size = 16, color }: IconProps) {
  const tooth = size * 0.18;
  return (
    <Box size={size}>
      {[0, 45, 90, 135].map((deg) => (
        <View
          key={deg}
          style={{
            position: 'absolute',
            width: size * 0.2,
            height: size,
            borderTopWidth: tooth,
            borderBottomWidth: tooth,
            borderColor: color,
            borderRadius: 1,
            transform: [{ rotate: `${deg}deg` }],
          }}
        />
      ))}
      <View
        style={{
          width: size * 0.7,
          height: size * 0.7,
          borderRadius: size,
          borderWidth: size * 0.15,
          borderColor: color,
        }}
      />
    </Box>
  );
}

/** Keyboard: a rounded outline with two rows of keys and a space bar. */
export function KeyboardIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  const key = Math.max(1.5, size * 0.12);
  const row = (top: number) => (
    <View style={{ position: 'absolute', top, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: key * 0.9 }}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ width: key, height: key, borderRadius: key / 4, backgroundColor: color }} />
      ))}
    </View>
  );
  return (
    <Box size={size}>
      <View style={{ width: size, height: size * 0.72, borderRadius: size * 0.14, borderWidth: s, borderColor: color }}>
        {row(size * 0.08)}
        {row(size * 0.08 + key * 1.5)}
        <View
          style={{
            position: 'absolute',
            bottom: size * 0.07,
            left: size * 0.3 - s,
            right: size * 0.3 - s,
            height: key * 0.8,
            borderRadius: key / 4,
            backgroundColor: color,
          }}
        />
      </View>
    </Box>
  );
}

/** Speech bubble with a tail at the bottom left. */
export function FeedbackIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.9,
          height: size * 0.66,
          marginTop: -size * 0.14,
          borderWidth: s,
          borderColor: color,
          borderRadius: size * 0.2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: size * 0.46, height: s, backgroundColor: color, borderRadius: s / 2 }} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: size * 0.22,
          bottom: size * 0.06,
          width: 0,
          height: 0,
          borderLeftWidth: size * 0.22,
          borderTopWidth: size * 0.22,
          borderLeftColor: 'transparent',
          borderTopColor: color,
        }}
      />
    </Box>
  );
}
