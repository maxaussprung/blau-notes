import React, { ReactNode, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusOnOpen } from '@/editor/focus';
import { CloseIcon } from './icons';
import { DialogFrame, IconButton } from './primitives';
import { useTheme } from './theme';

/** Wide enough for a centred card (and two columns in the shortcuts list); narrower: near full-screen. */
export const DIALOG_COLUMNS = 600;

/**
 * A dialog over the current page, the one look shared by Keyboard shortcuts and Feedback: a header with the title,
 * ✕ and an optional line / control below it, then a scrolling body. A centred card on wide screens, near
 * full-screen on phones (room for the on-screen keyboard on iOS). Esc (RN Web's Modal, on key up) and Android's Back
 * call `onRequestClose` (default `onClose`); the backdrop and ✕ call `onClose`. RN Web's Modal traps focus.
 */
export function Dialog({
  visible,
  onClose,
  onRequestClose = onClose,
  title,
  subtitle,
  header,
  maxWidth,
  fill,
  initialFocus,
  fallbackFocus,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onRequestClose?: () => void;
  title: string;
  /** A muted line under the title (wide screens). */
  subtitle?: string;
  /** Under the title, inside the header (e.g. a search field). */
  header?: ReactNode;
  /** Card width on wide screens. */
  maxWidth: number;
  /** Wide screens: take the full height (up to 860) instead of fitting the content. */
  fill?: boolean;
  /** Focused once open (web). */
  initialFocus?: () => any;
  /** Focus on close when the opener is gone (e.g. a row in the phone drawer, which closes first). */
  fallbackFocus?: () => any;
  children: ReactNode;
}) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width >= DIALOG_COLUMNS;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Frame
          onClose={onClose}
          label={title}
          fallbackFocus={fallbackFocus}
          initialFocus={initialFocus}
          cardStyle={[
            { overflow: 'hidden' },
            wide
              ? fill
                ? { maxWidth, height: '100%', maxHeight: 860 }
                : { maxWidth, maxHeight: '100%' }
              : { flex: 1, marginTop: insets.top, marginBottom: insets.bottom },
          ]}
        >
          <View style={{ paddingHorizontal: wide ? 24 : 16, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, color: t.text, fontSize: wide ? 22 : 19, fontWeight: '700' }} accessibilityRole="header">
                {title}
              </Text>
              <IconButton icon={<CloseIcon size={16} color={t.muted} />} title="Close (Esc)" onPress={onClose} target={36} />
            </View>
            {!!subtitle && wide && <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>{subtitle}</Text>}
            {header}
          </View>
          <ScrollView
            style={wide && !fill ? { flexShrink: 1 } : { flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: wide ? 24 : 16, paddingBottom: 24 }}
          >
            {children}
          </ScrollView>
        </Frame>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * DialogFrame that focuses `initialFocus()` once open (the page editor and RN Web's Modal both move focus then) and,
 * on close, finds the block that was being edited: its text field is gone by then (a block shows formatted text
 * when it loses focus), so focus goes to that block's text instead.
 */
function Frame({ initialFocus, fallbackFocus, ...props }: React.ComponentProps<typeof DialogFrame> & { initialFocus?: () => any }) {
  // Read during the render that opens the dialog: focus is still on the opener. Web only.
  const [trail] = useState(() => {
    const out: Element[] = [];
    if (Platform.OS !== 'web' || typeof document === 'undefined') return out;
    for (let el = document.activeElement; el && el !== document.body; el = el.parentElement) out.push(el);
    return out;
  });
  useFocusOnOpen(!!initialFocus, () => initialFocus?.());
  const blockText = () => {
    const stops = trail.find((el) => el.isConnected)?.querySelectorAll('[data-blockstop]');
    return stops?.length === 1 ? stops[0] : null;
  };
  return <DialogFrame {...props} fallbackFocus={() => blockText() ?? fallbackFocus?.()} />;
}
