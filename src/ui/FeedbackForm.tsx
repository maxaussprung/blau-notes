import React, { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';
import { usePathname } from 'expo-router';
import { attachment, pageIdOf } from '@/lib/appInfo';
import { ISSUE_KINDS, IssueKind, issueUrl, OPEN_ISSUES_URL } from '@/lib/issues';
import { openUrl } from '@/lib/openUrl';
import { CheckBox } from './CheckBox';
import { Button, inputText, radioKeys, spaceKey } from './primitives';
import { mono, useTheme } from './theme';

/**
 * A form for a new GitHub issue: type, title, description, and optional app info / page content
 * (previewed exactly as sent, see src/lib/appInfo.ts). "Open on
 * GitHub…" opens the prefilled issue form in the browser; nothing is kept in the app.
 * Shown in the Feedback dialog (src/ui/FeedbackModal.tsx). "This page" is the route open underneath it.
 */
export function FeedbackForm({
  titleRef,
  onOpened,
  onCancel,
}: {
  /** The title field, e.g. for the dialog to focus it once open. */
  titleRef?: React.RefObject<any>;
  onOpened?: () => void;
  onCancel?: () => void;
}) {
  const t = useTheme();
  const [kind, setKind] = useState<IssueKind>('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [withInfo, setWithInfo] = useState(true); // on by default for bugs only
  const [withPage, setWithPage] = useState(false); // always opt-in, reset after each report
  const path = usePathname();
  const onPage = !!pageIdOf(path);
  // Re-render the preview when the window or theme changes (attachment() reads them directly).
  useWindowDimensions();
  useColorScheme();
  const [hint, setHint] = useState('');
  const descRef = useRef<any>(null);

  const pick = (k: IssueKind) => {
    setKind(k);
    setWithInfo(k === 'bug');
  };

  const attached = attachment(path, { info: withInfo, pageContent: onPage && withPage });
  const draft = { kind, title, description, appInfo: attached || undefined };
  const { shortened } = issueUrl(draft);

  const open = () => {
    if (!title.trim()) {
      setHint('Add a title first.');
      return;
    }
    openUrl(issueUrl(draft).url);
    setTitle('');
    setDescription('');
    setWithInfo(kind === 'bug');
    setWithPage(false);
    setHint('Opened on GitHub. Submit it there.');
    onOpened?.();
  };

  const input = {
    color: t.text,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    ...inputText,
    backgroundColor: t.bg,
  } as const;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} role="radiogroup" accessibilityLabel="Type">
        {ISSUE_KINDS.map((k, i) => (
          <Pressable
            key={k.kind}
            role="radio"
            aria-checked={kind === k.kind}
            accessibilityState={{ checked: kind === k.kind }}
            // One tab stop for the group; arrows move and select (roving focus).
            tabIndex={kind === k.kind ? 0 : -1}
            {...spaceKey(() => pick(k.kind), radioKeys(i, ISSUE_KINDS.length, (n) => pick(ISSUE_KINDS[n].kind)))}
            onPress={() => pick(k.kind)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: kind === k.kind ? t.accent : t.border,
              backgroundColor: kind === k.kind ? t.accentSoft : 'transparent',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: k.color }} />
              <Text style={{ color: t.text, fontSize: 13 }}>{k.label}</Text>
            </View>
          </Pressable>
        ))}
      </View>
      <Text style={{ color: t.muted, fontSize: 13, marginTop: -4 }}>{ISSUE_KINDS.find((k) => k.kind === kind)?.description}</Text>
      <TextInput
        ref={titleRef}
        accessibilityLabel="Title"
        placeholder="Title"
        placeholderTextColor={t.faint}
        value={title}
        onChangeText={(v) => {
          setTitle(v);
          setHint('');
        }}
        onSubmitEditing={() => descRef.current?.focus()}
        style={input}
      />
      <TextInput
        ref={descRef}
        accessibilityLabel="Description"
        placeholder="Description – what happened, what you'd like, or what you want to know"
        placeholderTextColor={t.faint}
        value={description}
        onChangeText={setDescription}
        multiline
        style={[input, { minHeight: 110, textAlignVertical: 'top' }]}
      />
      {shortened && (
        <Text style={{ color: t.warning, fontSize: 13 }}>
          The description is too long for a link and will be shortened. Paste the rest on GitHub.
        </Text>
      )}
      <Toggle label="Include app info" checked={withInfo} onPress={() => setWithInfo((v) => !v)} />
      {onPage && (
        <View style={{ gap: 4 }}>
          <Toggle label="Include this page's content" checked={withPage} onPress={() => setWithPage((v) => !v)} />
          <Text style={{ color: withPage ? t.danger : t.muted, fontSize: 13, marginLeft: 26 }}>
            The issue is public: anyone can read the text of this page.
          </Text>
        </View>
      )}
      {!!attached && (
        <ScrollView
          style={{ maxHeight: 160, borderWidth: 1, borderColor: t.border, borderRadius: 8, backgroundColor: t.codeBg }}
          contentContainerStyle={{ padding: 10 }}
          accessibilityLabel="Attached to the issue"
        >
          <Text selectable style={{ color: t.muted, fontSize: 12, fontFamily: mono }}>
            {attached}
          </Text>
        </ScrollView>
      )}
      <Text style={{ color: t.muted, fontSize: 13 }}>
        Opens GitHub in your browser, where you need an account to submit. Issues are public.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Button label="Open on GitHub…" kind="primary" onPress={open} />
        {onCancel && <Button label="Cancel" onPress={onCancel} />}
        <Text
          role="link"
          // A real link: focusable, Enter opens it (openUrl, so the desktop app uses the system browser).
          {...(Platform.OS === 'web' ? ({ href: OPEN_ISSUES_URL, hrefAttrs: { target: '_blank', rel: 'noopener' } } as any) : null)}
          onPress={(e: any) => {
            e?.preventDefault?.();
            openUrl(OPEN_ISSUES_URL);
          }}
          style={{ color: t.accent, fontSize: 14, marginLeft: 'auto', paddingVertical: 6 }}
        >
          View open issues…
        </Text>
      </View>
      {!!hint && <Text style={{ color: t.muted, fontSize: 13 }}>{hint}</Text>}
    </View>
  );
}

function Toggle({ label, checked, onPress }: { label: string; checked: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      role="checkbox"
      aria-checked={checked}
      accessibilityState={{ checked }}
      {...spaceKey(onPress)}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingVertical: 2 }}
    >
      <CheckBox checked={checked} color={t.accent} ring={t.faint} mark={t.onAccent} />
      <Text style={{ color: t.text, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}
