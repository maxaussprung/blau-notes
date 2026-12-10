/**
 * Settings → Profile, at the top of Settings (src/data/profiles.ts, src/data/profileActions.ts). Profiles work like
 * Chrome profiles: in the desktop app each window is one profile, with its own notes, settings and sync.
 *
 * - This profile: its name (Rename… – the window title follows) and its colour, from the space colours; the colour
 *   is used for the small circle with the initial and nothing else.
 * - Desktop app only: Other profiles – each with its circle, name and Open (a new window, or its window brought to the
 *   front) –, Add profile… (name and colour, then it opens in a new window) and Delete this profile… (a backup
 *   first, never the last profile; the window closes, or opens another profile when it is the only one).
 * - Phone and web: exactly one profile – only name and colour.
 */
import React, { useState } from 'react';
import { Modal, Pressable, Text, TextInput, useColorScheme, View } from 'react-native';
import { useRow, useTable } from 'tinybase/ui-react';
import { DEVICE } from '@/data/local';
import { createProfile, deleteProfile, deleteQuestion, openProfile, profilePageCount } from '@/data/profileActions';
import {
  currentProfileId, listProfiles, nextProfileColor, profileColor, profileName, PROFILES, renameProfile, setProfileColor,
  type Profile,
} from '@/data/profiles';
import { profileSync } from '@/data/syncSettings';
import { canOpenWindows } from '@/lib/profileWindows';
import { ConfirmDialog, type Confirm } from './ConfirmDialog';
import { RenameIcon, useIconScale } from './icons';
import { Button, DialogFrame, IconButton, inputText, radioKeys, rowButtonWidth, spaceKey } from './primitives';
import { PromptDialog } from './PromptDialog';
import { useShell } from './shell';
import { SPACE_COLOR_IDS, SPACE_COLORS, resolveSpaceColor, type SpaceColor } from './spaceColors';
import { useTheme } from './theme';

/** A circle in the profile's colour with its initial. */
function ProfileBadge({ name, color, size: base = 28 }: { name: string; color: SpaceColor; size?: number }) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const size = Math.round(base * useIconScale());
  return (
    <View
      aria-hidden
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: resolveSpaceColor(color, dark), alignItems: 'center', justifyContent: 'center' }}
    >
      <Text allowFontScaling={false} style={{ color: t.onSpace, fontSize: size * 0.5, fontWeight: '700' }}>
        {[...name.trim()][0]?.toUpperCase() ?? '?'}
      </Text>
    </View>
  );
}

/** The space colours as a radio group (one tab stop, arrows move). */
function ColorChoice({ value, onChange, label }: { value: SpaceColor; onChange: (c: SpaceColor) => void; label: string }) {
  const t = useTheme();
  const { isWide } = useShell();
  const dark = useColorScheme() === 'dark';
  const size = isWide ? 22 : 28;
  return (
    <View role="radiogroup" aria-label={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: isWide ? 8 : 12 }}>
      {SPACE_COLOR_IDS.map((c, i) => (
        <Pressable
          key={c}
          role="radio"
          aria-checked={c === value}
          accessibilityLabel={SPACE_COLORS[c].label}
          tabIndex={c === value ? 0 : -1}
          {...spaceKey(() => onChange(c), radioKeys(i, SPACE_COLOR_IDS.length, (n) => onChange(SPACE_COLOR_IDS[n])))}
          onPress={() => onChange(c)}
          hitSlop={isWide ? 4 : 8}
          style={({ focused }: any) => ({
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: dark ? SPACE_COLORS[c].dark : SPACE_COLORS[c].light,
            borderWidth: 2,
            borderColor: c === value || focused ? t.text : 'transparent',
          })}
        />
      ))}
    </View>
  );
}

type Message = { text: string; error?: boolean } | null;

export function ProfileSection() {
  const t = useTheme();
  const { isWide } = useShell();
  const k = useIconScale();
  const id = currentProfileId();
  useRow(PROFILES, id, DEVICE); // its name and colour (re-render on change)
  useTable(PROFILES, DEVICE); // the other profiles (also changed from another window)
  const name = profileName(id);
  const color = profileColor(id);
  const others = canOpenWindows ? listProfiles().filter((p) => p.id !== id) : [];
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [message, setMessage] = useState<Message>(null);

  const askDelete = async () => {
    setMessage(null);
    const pages = await profilePageCount(id);
    const synced = profileSync(id) ? ' Its synced copy stays on the sync server.' : '';
    setConfirm({
      title: `Delete profile “${name}”?`,
      message: `${deleteQuestion(name, pages)}${synced}`,
      confirmLabel: 'Delete profile',
      onConfirm: () => {
        setMessage({ text: `Saving a backup of “${name}”…` });
        void deleteProfile(id).then(
          (res) => setMessage(res.ok ? { text: `“${name}” was deleted. Its backup: ${res.backup}` } : { text: res.error, error: true }),
          () => setMessage({ text: `“${name}” couldn’t be deleted.`, error: true }),
        );
      },
    });
  };

  const open = (p: Profile) => {
    setMessage(null);
    void openProfile(p.id).catch(() => setMessage({ text: `“${p.name}” couldn’t be opened in a new window.`, error: true }));
  };

  return (
    <View>
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 24 }} role="heading" aria-level={2}>
        Profile
      </Text>
      <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, marginTop: 10, paddingHorizontal: 14, paddingVertical: 10, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <ProfileBadge name={name} color={color} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: t.muted, fontSize: 13 }}>This profile</Text>
            <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: '500' }}>
              {name}
            </Text>
          </View>
          <IconButton
            icon={<RenameIcon size={Math.round(16 * Math.min(k, 1.5))} color={t.muted} />}
            target={isWide ? 32 : 44}
            width={rowButtonWidth(isWide)}
            title="Rename profile"
            onPress={() => setRenaming(true)}
          />
        </View>
        <View style={{ gap: 8 }}>
          <Text style={{ color: t.muted, fontSize: 13 }}>Colour</Text>
          <ColorChoice value={color} onChange={(c) => setProfileColor(id, c)} label="Profile colour" />
        </View>
      </View>

      {canOpenWindows && (
        <>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '600', marginTop: 18 }} role="heading" aria-level={3}>
            Other profiles
          </Text>
          <Text style={{ color: t.muted, fontSize: 13, marginTop: 2, lineHeight: 19 }}>
            Each profile has its own notes, sync and window.
          </Text>
          {others.length > 0 && (
            <View role="list" aria-label="Other profiles" style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, marginTop: 10 }}>
              {others.map((p, i) => (
                <View
                  key={p.id}
                  role="listitem"
                  aria-label={p.name}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 48,
                    paddingVertical: 6,
                    paddingLeft: 14,
                    paddingRight: 8,
                    ...(i > 0 ? { borderTopWidth: 1, borderTopColor: t.border } : null),
                  }}
                >
                  <ProfileBadge name={p.name} color={p.color} size={24} />
                  <Text numberOfLines={1} style={{ color: t.text, fontSize: 15, flex: 1 }}>
                    {p.name}
                  </Text>
                  <Button label="Open" a11yLabel={`Open “${p.name}”`} onPress={() => open(p)} />
                </View>
              ))}
            </View>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <Button label="Add profile…" onPress={() => setAdding(true)} />
            {others.length > 0 && <Button label="Delete this profile…" kind="danger" onPress={() => void askDelete()} />}
          </View>
        </>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" aria-live="polite" style={{ color: message.error ? t.danger : t.muted, fontSize: 13, marginTop: 8 }}>
          {message.text}
        </Text>
      )}

      <PromptDialog
        visible={renaming}
        title="Rename profile"
        label="Name"
        initial={name}
        confirmLabel="Rename"
        onSubmit={async (value) => renameProfile(id, value)}
        onClose={() => setRenaming(false)}
      />
      <AddProfileDialog visible={adding} onClose={() => setAdding(false)} />
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </View>
  );
}

/** "Add profile…": a name and a colour; the new profile opens in its own window. */
function AddProfileDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState('');
  const [color, setColor] = useState<SpaceColor>(nextProfileColor);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // Opening (again) starts empty, with the next free colour.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setName('');
      setColor(nextProfileColor());
      setProblem('');
    }
  }
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await createProfile(name, color);
      if (p) setProblem(p);
      else onClose();
    } catch {
      setProblem('That didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <DialogFrame onClose={onClose} label="Add profile" cardStyle={{ maxWidth: 400, padding: 18, gap: 10 }}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
          Add profile
        </Text>
        <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
          A profile has its own notes, sync and window – for example Work and Private.
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <ProfileBadge name={name || '?'} color={color} />
          <TextInput
            value={name}
            onChangeText={(v) => {
              setName(v);
              setProblem('');
            }}
            autoFocus
            accessibilityLabel="Name"
            placeholder="Name"
            placeholderTextColor={t.faint}
            aria-invalid={!!problem}
            onSubmitEditing={() => void submit()}
            style={{
              flex: 1,
              color: t.text,
              borderWidth: 1,
              borderColor: problem ? t.danger : t.border,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 15,
              ...inputText,
              backgroundColor: t.bg,
            }}
          />
        </View>
        {!!problem && (
          <Text accessibilityLiveRegion="polite" role="alert" style={{ color: t.danger, fontSize: 13 }}>
            {problem}
          </Text>
        )}
        <Text style={{ color: t.muted, fontSize: 13 }}>Colour</Text>
        <ColorChoice value={color} onChange={setColor} label="Profile colour" />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
          <Button label="Cancel" onPress={onClose} />
          <Button label={busy ? 'Working…' : 'Add profile'} kind="primary" onPress={() => void submit()} />
        </View>
      </DialogFrame>
    </Modal>
  );
}
