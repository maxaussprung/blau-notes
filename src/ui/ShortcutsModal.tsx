import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Combo, combosFor, filterShortcuts, isApple, keyLabel, Shortcut } from '@/lib/shortcuts';
import { useFocusOnOpen } from '@/editor/focus';
import { CloseIcon } from './icons';
import { DialogFrame, IconButton } from './primitives';
import { mono, Theme, useTheme } from './theme';

/**
 * Keyboard shortcuts & Markdown reference: a dialog over the current page (sidebar, Settings → Help, ⌘/Ctrl+/,
 * Help → Keyboard Shortcuts in the desktop app, the /shortcuts link). The list itself lives in src/lib/shortcuts.ts.
 * Esc clears the search first, then closes; so do the backdrop and ✕. Near full-screen on phones.
 */
export function ShortcutsModal({
  visible,
  onClose,
  fallbackFocus,
}: {
  visible: boolean;
  onClose: () => void;
  /** Focus on close when the opener is gone (e.g. the row in the phone drawer, which closes first). */
  fallbackFocus?: () => any;
}) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const groups = useMemo(() => filterShortcuts(query), [query]);
  const searchRef = useRef<any>(null);
  // Two columns (keys | what they do) when there is room; stacked and near full-screen on phones.
  const columns = width >= 600;
  const close = () => {
    setQuery('');
    onClose();
  };
  // RN Web's Modal calls this on Esc (key up), Android on Back.
  const requestClose = () => (query ? setQuery('') : close());

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={requestClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Frame
          onClose={close}
          label="Keyboard shortcuts"
          fallbackFocus={fallbackFocus}
          initialFocus={Platform.OS === 'web' && columns ? () => searchRef.current : undefined}
          cardStyle={[
            { overflow: 'hidden' },
            columns ? { maxWidth: 760, height: '100%', maxHeight: 860 } : { flex: 1, marginTop: insets.top, marginBottom: insets.bottom },
          ]}
        >
          <View style={{ paddingHorizontal: columns ? 24 : 16, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, color: t.text, fontSize: columns ? 22 : 19, fontWeight: '700' }} accessibilityRole="header">
                Keyboard shortcuts & Markdown
              </Text>
              <IconButton icon={<CloseIcon size={16} color={t.muted} />} title="Close (Esc)" onPress={close} target={36} />
            </View>
            {Platform.OS === 'web' && columns && (
              <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>Open and close this list from anywhere with {isApple ? '⌘/' : 'Ctrl+/'}.</Text>
            )}
            <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center' }}>
              <TextInput
                ref={searchRef}
                value={query}
                onChangeText={setQuery}
                placeholder="Search – e.g. bold, table, Tab, link"
                placeholderTextColor={t.faint}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Search shortcuts"
                returnKeyType="search"
                style={{
                  flex: 1,
                  color: t.text,
                  borderWidth: 1,
                  borderColor: t.border,
                  borderRadius: 8,
                  paddingLeft: 12,
                  paddingRight: 40,
                  paddingVertical: 9,
                  fontSize: 15,
                  backgroundColor: t.bg,
                }}
              />
              {!!query && (
                <View style={{ position: 'absolute', right: 4 }}>
                  <IconButton
                    icon={<CloseIcon size={14} color={t.muted} />}
                    title="Clear search"
                    onPress={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                  />
                </View>
              )}
            </View>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: columns ? 24 : 16, paddingBottom: 24 }}
          >
            {groups.length === 0 && (
              <Text style={{ color: t.muted, fontSize: 14, marginTop: 24 }} accessibilityLiveRegion="polite">
                Nothing matches “{query.trim()}”.
              </Text>
            )}

            {groups.map((g) => (
              <View key={g.id} style={{ marginTop: 20 }}>
                <Text style={{ color: t.text, fontSize: 17, fontWeight: '600' }} accessibilityRole="header">
                  {g.title}
                </Text>
                {!!g.intro && <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>{g.intro}</Text>}
                <View style={{ marginTop: 10, borderWidth: 1, borderColor: t.border, borderRadius: 10, overflow: 'hidden' }}>
                  {g.items.map((s, i) => (
                    <Item key={i} s={s} first={i === 0} columns={columns} t={t} />
                  ))}
                </View>
              </View>
            ))}

            <Text style={{ color: t.muted, fontSize: 12, marginTop: 24 }}>
              {isApple ? 'Keys are shown for macOS and iOS; use Ctrl instead of ⌘ on Windows and Linux.' : 'On a Mac, use ⌘ instead of Ctrl.'}
            </Text>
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

function Item({ s, first, columns, t }: { s: Shortcut; first: boolean; columns: boolean; t: Theme }) {
  const combos = combosFor(s);
  return (
    <View
      style={{
        flexDirection: columns ? 'row' : 'column',
        alignItems: columns ? 'flex-start' : 'stretch',
        gap: columns ? 16 : 6,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: t.border,
      }}
    >
      <View style={{ width: columns ? 220 : undefined, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        {combos.map((c, i) => (
          <React.Fragment key={`k${i}`}>
            {i > 0 && <Or t={t} />}
            <Keys c={c} t={t} />
          </React.Fragment>
        ))}
        {(s.type ?? []).map((x, i) => (
          <React.Fragment key={`t${i}`}>
            {(i > 0 || combos.length > 0) && <Or t={t} />}
            <Typed text={x} t={t} />
          </React.Fragment>
        ))}
        {!!s.action && <Text style={{ color: t.text, fontSize: 14, fontWeight: '500' }}>{s.action}</Text>}
      </View>
      <View style={{ flex: columns ? 1 : undefined, minWidth: 0 }}>
        <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
          {s.type && !combos.length && <Text style={{ color: t.faint }}>→ </Text>}
          {s.does}
        </Text>
        {!!s.note && <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18, marginTop: 2 }}>{s.note}</Text>}
      </View>
    </View>
  );
}

function Or({ t }: { t: Theme }) {
  return <Text style={{ color: t.muted, fontSize: 12 }}>or</Text>;
}

/** One combo as keycaps: ⌘ ⇧ Z on Apple, Ctrl + Shift + Z elsewhere. */
function Keys({ c, t }: { c: Combo; t: Theme }) {
  const label = c.keys.map((k) => keyLabel(k)).join(isApple ? ' ' : ' + ');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: isApple ? 3 : 4 }} accessibilityLabel={label} accessible>
      {c.keys.map((k, i) => (
        <React.Fragment key={i}>
          {i > 0 && !isApple && <Text style={{ color: t.faint, fontSize: 12 }}>+</Text>}
          <Cap label={keyLabel(k)} t={t} />
        </React.Fragment>
      ))}
    </View>
  );
}

function Cap({ label, t }: { label: string; t: Theme }) {
  const symbol = label.length === 1;
  return (
    <View
      style={{
        minWidth: 24,
        height: 24,
        paddingHorizontal: symbol ? 4 : 7,
        borderRadius: 5,
        borderWidth: 1,
        borderBottomWidth: 2,
        borderColor: t.border,
        backgroundColor: t.codeBg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: t.text, fontSize: symbol ? 13 : 12, fontWeight: '500' }}>{label}</Text>
    </View>
  );
}

/** Text you type, in mono; a trailing space is shown as ␣ so "# " doesn't read as "#". */
function Typed({ text, t }: { text: string; t: Theme }) {
  const trailing = text.length > 1 && text.endsWith(' ');
  const body = trailing ? text.slice(0, -1) : text;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.codeBg, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 }}
      accessibilityLabel={trailing ? `${body} followed by a space` : body}
      accessible
    >
      <Text style={{ color: t.danger, fontFamily: mono, fontSize: 13 }}>{body}</Text>
      {trailing && <Text style={{ color: t.faint, fontFamily: mono, fontSize: 13 }}>␣</Text>}
    </View>
  );
}
