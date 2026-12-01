import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { closeShortcuts, Combo, combosFor, filterShortcuts, isApple, keyLabel, Shortcut } from '@/lib/shortcuts';
import { Header } from '@/ui/Header';
import { IconButton } from '@/ui/primitives';
import { mono, Theme, useTheme } from '@/ui/theme';

/** Keyboard shortcuts & Markdown reference. The list itself lives in src/lib/shortcuts.ts. */
export default function ShortcutsScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const groups = useMemo(() => filterShortcuts(query), [query]);
  const searchRef = useRef<any>(null);
  // Two columns (keys | what they do) when there is room; stacked on phones.
  const columns = width >= 600;

  // Esc goes back (the search field clears itself first). Web/desktop only.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      closeShortcuts();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <View style={{ flex: 1 }}>
      <Header title="Keyboard shortcuts" right={<IconButton label="✕" title="Close (Esc)" onPress={closeShortcuts} target={36} />} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, paddingBottom: 60, maxWidth: 760, width: '100%', alignSelf: 'center' }}
      >
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }} accessibilityRole="header">
          Keyboard shortcuts & Markdown
        </Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          What each key and each bit of Markdown does. Open this list from anywhere with {isApple ? '⌘/' : 'Ctrl+/'}.
        </Text>

        <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center' }}>
          <TextInput
            ref={searchRef}
            value={query}
            onChangeText={setQuery}
            autoFocus={Platform.OS === 'web' && columns}
            placeholder="Search – e.g. bold, table, Tab, link"
            placeholderTextColor={t.faint}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search shortcuts"
            returnKeyType="search"
            onKeyPress={(e: any) => {
              // RN Web's TextInput keeps Esc from reaching the window listener: handle it here too.
              if (e.nativeEvent.key !== 'Escape') return;
              e.preventDefault?.();
              if (query) setQuery('');
              else closeShortcuts();
            }}
            style={{
              flex: 1,
              color: t.text,
              borderWidth: 1,
              borderColor: t.border,
              borderRadius: 8,
              paddingLeft: 12,
              paddingRight: 40,
              paddingVertical: 10,
              fontSize: 15,
              backgroundColor: t.bg,
            }}
          />
          {!!query && (
            <View style={{ position: 'absolute', right: 4 }}>
              <IconButton
                label="✕"
                size={14}
                title="Clear search"
                onPress={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              />
            </View>
          )}
        </View>

        {groups.length === 0 && (
          <Text style={{ color: t.muted, fontSize: 14, marginTop: 24 }} accessibilityLiveRegion="polite">
            Nothing matches “{query.trim()}”.
          </Text>
        )}

        {groups.map((g) => (
          <View key={g.id} style={{ marginTop: 28 }}>
            <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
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

        <Text style={{ color: t.muted, fontSize: 12, marginTop: 28 }}>
          {isApple ? 'Keys are shown for macOS and iOS; use Ctrl instead of ⌘ on Windows and Linux.' : 'On a Mac, use ⌘ instead of Ctrl.'}
        </Text>
      </ScrollView>
    </View>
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
