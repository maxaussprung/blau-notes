import React, { ReactNode, useEffect, useState } from 'react';
import { Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native';
import { useTheme } from './theme';

/**
 * Web: Space activates a custom control. react-native-web renders role="button" as a native
 * <button> (Space works by itself) and only reacts to Enter on other roles – spread this onto
 * checkboxes, radios, switches, tree items… `onKeyDown` runs first and may `preventDefault()`.
 */
export function spaceKey(onPress?: () => void, onKeyDown?: (e: any) => void): { onKeyDown?: (e: any) => void } {
  if (Platform.OS !== 'web') return onKeyDown ? { onKeyDown } : {};
  return {
    onKeyDown: (e: any) => {
      onKeyDown?.(e);
      if (e.defaultPrevented || e.nativeEvent?.key !== ' ' || e.target !== e.currentTarget) return;
      if (e.nativeEvent.metaKey || e.nativeEvent.ctrlKey || e.nativeEvent.altKey) return;
      e.preventDefault(); // no page scroll
      onPress?.();
    },
  };
}

/**
 * Roving focus in a radio group (one tab stop): arrows move to and select the previous / next
 * radio of the surrounding role="radiogroup", Home / End the first / last. Web only.
 */
export function radioKeys(index: number, count: number, select: (index: number) => void) {
  return (e: any) => {
    const key = e.nativeEvent?.key;
    const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
    if (!step && key !== 'Home' && key !== 'End') return;
    if (e.nativeEvent.metaKey || e.nativeEvent.ctrlKey || e.nativeEvent.altKey) return;
    e.preventDefault();
    const next = key === 'Home' ? 0 : key === 'End' ? count - 1 : (index + step + count) % count;
    select(next);
    const radios = e.currentTarget?.closest?.('[role="radiogroup"]')?.querySelectorAll?.('[role="radio"]');
    radios?.[next]?.focus();
  };
}

/** Accessibility props shared by the pressables below (`role` defaults to "button"). */
export type A11yProps = {
  role?: any;
  /** Accessible name; defaults to the visible text. */
  label?: string;
  tabIndex?: 0 | -1;
  onKeyDown?: (e: any) => void;
  onFocus?: (e: any) => void;
  nativeID?: string;
  'aria-expanded'?: boolean;
  'aria-selected'?: boolean;
  'aria-checked'?: boolean;
  'aria-current'?: any;
  'aria-level'?: number;
  'aria-haspopup'?: any;
};

/** A pressable row with hover feedback on desktop. */
export const Row = React.forwardRef<any, A11yProps & {
  /** Aliases of `role` / `label`. */
  accessibilityRole?: 'button' | 'link';
  accessibilityLabel?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  /** The press ended or was taken over (e.g. by a drag). */
  onPressOut?: () => void;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}>(function Row(
  { onPress, onLongPress, onPressOut, active, style, children, role: roleProp, label: labelProp, accessibilityRole, accessibilityLabel, onKeyDown, ...a11y },
  ref,
) {
  const role = roleProp ?? accessibilityRole ?? 'button';
  const label = labelProp ?? accessibilityLabel;
  const t = useTheme();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      ref={ref}
      role={role}
      aria-label={label}
      {...a11y}
      {...(role === 'button' ? (onKeyDown ? { onKeyDown } : {}) : spaceKey(onPress, onKeyDown))}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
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
});

/** Size of an icon button's hover square (its pressable target may be bigger). */
const HOVER_BOX = 26;

/**
 * Width of the buttons at the end of a list row (space star and trash, notebook rename, trash…): narrow so they sit
 * close together; their height stays the row's full touch target.
 */
export const rowButtonWidth = (wide: boolean) => (wide ? 28 : 36);

export function IconButton({
  label,
  icon,
  onPress,
  title,
  size = 16,
  color,
  target = 28,
  width,
  tabIndex,
  pressableRef,
  pressed,
  disabled,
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
  /** Narrower than `target` (the height stays `target`). */
  width?: number;
  tabIndex?: 0 | -1;
  pressableRef?: React.Ref<any>;
  /** A toggle's state (aria-pressed). */
  pressed?: boolean;
  /** Shown but does nothing (no hover, no press). */
  disabled?: boolean;
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      ref={pressableRef}
      role="button"
      tabIndex={tabIndex}
      accessibilityLabel={title}
      aria-pressed={pressed}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      hitSlop={6}
      style={{ minWidth: width ?? target, height: target, alignItems: 'center', justifyContent: 'center' }}
    >
      {/* The hover is a small square around the icon, not the whole (touch-sized) target. */}
      <View
        style={{
          minWidth: Math.min(target, HOVER_BOX),
          height: Math.min(target, HOVER_BOX),
          borderRadius: 6,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 4,
          backgroundColor: hover && !disabled ? t.hover : 'transparent',
        }}
      >
        {icon ?? <Text style={{ fontSize: size, color: color ?? t.muted }}>{label}</Text>}
      </View>
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  kind = 'plain',
  a11yLabel,
  nativeID,
}: {
  label: string;
  onPress: () => void;
  kind?: 'plain' | 'primary' | 'danger';
  /** Accessible name when the visible label alone is ambiguous (e.g. "Restore “Groceries”"). */
  a11yLabel?: string;
  /** DOM id on web (e.g. to move focus to it). */
  nativeID?: string;
}) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  const bg = kind === 'primary' ? t.accent : hover ? t.hover : 'transparent';
  const color = kind === 'primary' ? t.onAccent : kind === 'danger' ? t.danger : t.text;
  return (
    <Pressable
      nativeID={nativeID}
      role="button"
      aria-label={a11yLabel}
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

/**
 * A dialog backdrop that closes on a tap but is no tab stop (react-native-web's Modal focuses the
 * first focusable element on open, which used to be the backdrop), wrapping a card that swallows
 * taps. Render it as the content of an RN `Modal`.
 *
 * Web: on close, focus goes back to the control that had it when the dialog opened (RN Web's own
 * restore remembers whatever an autoFocus inside the dialog grabbed first), or – when that control
 * is gone (the deleted item, the closed drawer) – to `fallbackFocus()`.
 */
export function DialogFrame({
  onClose,
  label,
  cardStyle,
  fallbackFocus,
  children,
}: {
  onClose: () => void;
  label?: string;
  cardStyle?: StyleProp<ViewStyle>;
  fallbackFocus?: () => any;
  children: ReactNode;
}) {
  const t = useTheme();
  // Read during the render that opens the dialog: focus is still on the opener.
  const [opener] = useState(() => (Platform.OS === 'web' && typeof document !== 'undefined' ? document.activeElement : null));
  const fallback = React.useRef(fallbackFocus);
  useEffect(() => {
    fallback.current = fallbackFocus;
  });
  useEffect(
    () => () => {
      if (Platform.OS !== 'web') return;
      // After the Modal (and its focus trap) has gone.
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return; // someone else placed focus
        const target = opener && opener !== document.body && opener.isConnected ? opener : fallback.current?.();
        (target as any)?.focus?.();
      }, 0);
    },
    [opener],
  );
  return (
    <View
      onStartShouldSetResponder={() => true}
      onResponderRelease={onClose}
      style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}
    >
      <View
        role="dialog"
        aria-modal
        aria-label={label}
        onStartShouldSetResponder={() => true}
        style={[{ backgroundColor: t.card, borderRadius: 12, width: '100%', alignSelf: 'center' }, cardStyle]}
      >
        {children}
      </View>
    </View>
  );
}

/** Web: focus a host element (RN refs are DOM nodes there) on the next frame, after a re-render. */
export function focusLater(get: () => any) {
  if (Platform.OS !== 'web') return;
  requestAnimationFrame(() => get()?.focus?.());
}

/**
 * Spread into the style of a one-line TextInput (15 px text): without a line height iOS draws the placeholder at
 * the bottom of a padded box instead of in its middle. Web keeps the browser's own.
 */
export const inputText = Platform.OS === 'web' ? {} : ({ lineHeight: 20 } as const);
