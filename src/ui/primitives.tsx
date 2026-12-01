import React, { ReactNode, useState } from 'react';
import { Pressable, StyleProp, Text, View, ViewStyle } from 'react-native';
import { useTheme } from './theme';

/** A pressable row with hover feedback on desktop. */
export function Row({
  onPress,
  onLongPress,
  active,
  style,
  children,
  accessibilityRole,
  accessibilityLabel,
}: {
  accessibilityRole?: 'button' | 'link';
  accessibilityLabel?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 6,
          gap: 8,
          backgroundColor: active ? t.active : hover ? t.hover : 'transparent',
        },
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}

export function IconButton({
  label,
  icon,
  onPress,
  title,
  size = 16,
  color,
  target = 28,
}: {
  label?: string;
  /** Drawn icon instead of a text `label`. */
  icon?: ReactNode;
  onPress: () => void;
  title?: string;
  size?: number;
  color?: string;
  /** Width and height of the pressable square (use ≥44 for touch). */
  target?: number;
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityLabel={title}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      hitSlop={6}
      style={{
        minWidth: target,
        height: target,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 4,
        backgroundColor: hover ? t.hover : 'transparent',
      }}
    >
      {icon ?? <Text style={{ fontSize: size, color: color ?? t.muted }}>{label}</Text>}
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  kind = 'plain',
}: {
  label: string;
  onPress: () => void;
  kind?: 'plain' | 'primary' | 'danger';
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  const bg = kind === 'primary' ? t.accent : hover ? t.hover : 'transparent';
  const color = kind === 'primary' ? t.onAccent : kind === 'danger' ? t.danger : t.text;
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 6,
        backgroundColor: bg,
        borderWidth: kind === 'primary' ? 0 : 1,
        borderColor: t.border,
        opacity: kind === 'primary' && hover ? 0.9 : 1,
      }}
    >
      <Text style={{ color, fontSize: 14, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 14, paddingBottom: 4 }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: t.muted }}>{children}</Text>
    </View>
  );
}
