import React, { useMemo, useRef, useState } from 'react';
import { Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Combo, combosFor, comboText, filterShortcuts, isApple, keyLabel, Shortcut } from '@/lib/shortcuts';
import { Dialog, DIALOG_COLUMNS } from './Dialog';
import { CloseIcon } from './icons';
import { IconButton, inputText } from './primitives';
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
  const [query, setQuery] = useState('');
  const groups = useMemo(() => filterShortcuts(query), [query]);
  const searchRef = useRef<any>(null);
  // Two columns (keys | what they do) when there is room; stacked and near full-screen on phones.
  const columns = width >= DIALOG_COLUMNS;
  const close = () => {
    setQuery('');
    onClose();
  };

  return (
    <Dialog
      visible={visible}
      onClose={close}
      // Esc clears the search first.
      onRequestClose={() => (query ? setQuery('') : close())}
      title="Keyboard shortcuts & Markdown"
      subtitle={Platform.OS === 'web' ? `Open and close this list from anywhere with ${comboText(['Mod', '/'])}.` : undefined}
      maxWidth={760}
      fill
      fallbackFocus={fallbackFocus}
      initialFocus={Platform.OS === 'web' && columns ? () => searchRef.current : undefined}
      header={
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
              ...inputText,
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
      }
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
    </Dialog>
  );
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
        {!!s.action && (
          <>
            {(combos.length > 0 || !!s.type?.length) && <Or t={t} />}
            <Text style={{ color: t.text, fontSize: 14, fontWeight: '500' }}>{s.action}</Text>
          </>
        )}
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
