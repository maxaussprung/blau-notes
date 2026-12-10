import React, { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useTheme } from './theme';

const W = 32;
const H = 18;
const KNOB = H - 4;

/**
 * A compact switch drawn with Views, so it looks the same everywhere (RN `Switch` renders as a
 * Material toggle on web). The label, when given, is part of the pressable target.
 */
export function Toggle({
  value,
  onValueChange,
  label,
  accessibilityLabel,
  labelFirst,
  wide,
  hitSlop = 6,
}: {
  value: boolean;
  onValueChange: (v: boolean) => void;
  label?: React.ReactNode;
  accessibilityLabel?: string;
  /** Label before the switch (default after). */
  labelFirst?: boolean;
  /** Fill the row: the label on the left, the switch at the right end (settings rows). */
  wide?: boolean;
  /** Extra pressable room around it (touch: enough for a 44pt target). */
  hitSlop?: number;
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const text =
    typeof label === 'string' ? <Text style={{ color: t.muted, fontSize: 13, flexShrink: 1 }}>{label}</Text> : label;
  const track = (
    <View
      style={[
        {
          width: W,
          height: H,
          borderRadius: H / 2,
          padding: 2,
          backgroundColor: value ? t.accent : hover ? t.muted : t.faint,
          justifyContent: 'center',
        },
        Platform.OS === 'web' && focus ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: t.accent, outlineOffset: 2 } as any) : null,
        Platform.OS === 'web' ? ({ transitionProperty: 'background-color', transitionDuration: '120ms' } as any) : null,
      ]}
    >
      <View
        style={[
          {
            width: KNOB,
            height: KNOB,
            borderRadius: KNOB / 2,
            backgroundColor: '#ffffff', // white in both themes, like the system switches
            transform: [{ translateX: value ? W - KNOB - 4 : 0 }],
            shadowColor: '#000',
            shadowOpacity: 0.2,
            shadowRadius: 1,
            shadowOffset: { width: 0, height: 1 },
            elevation: 1,
          },
          Platform.OS === 'web' ? ({ transitionProperty: 'transform', transitionDuration: '120ms' } as any) : null,
        ]}
      />
    </View>
  );
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      // The ring shows only for keyboard focus (Tab), not after a click or tap.
      onFocus={(e: any) => setFocus(Platform.OS === 'web' ? !!e?.target?.matches?.(':focus-visible') : true)}
      onBlur={() => setFocus(false)}
      // react-native-web activates only buttons on Space; a switch should toggle on it too.
      {...(Platform.OS === 'web'
        ? {
            onKeyDown: (e: any) => {
              if (e.nativeEvent?.key === ' ') {
                e.preventDefault();
                onValueChange(!value);
              }
            },
          }
        : null)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      aria-checked={value}
      accessibilityLabel={accessibilityLabel ?? (typeof label === 'string' ? label : undefined)}
      hitSlop={hitSlop}
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
        wide ? { flex: 1, justifyContent: 'space-between' } : null,
        Platform.OS === 'web' ? ({ outlineStyle: 'none', cursor: 'pointer' } as any) : null,
      ]}
    >
      {(labelFirst || wide) && text}
      {track}
      {!(labelFirst || wide) && text}
    </Pressable>
  );
}
