import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { LEGACY_FEEDBACK, LegacyFeedback, legacyToDraft, removeLegacyFeedback } from '@/data/legacyFeedback';
import { issueUrl } from '@/lib/issues';
import { openUrl } from '@/lib/openUrl';
import { FeedbackForm } from '@/ui/FeedbackForm';
import { Header } from '@/ui/Header';
import { Button, SectionLabel } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';

/** Feedback goes to GitHub Issues: a form that opens a prefilled issue. Nothing is kept in the app. */
export default function FeedbackScreen() {
  const t = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Header title="Feedback" />
      <ScrollView
        contentContainerStyle={{ padding: 20, maxWidth: 640, width: '100%', alignSelf: 'center' }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }} accessibilityRole="header">
          Feedback
        </Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, marginBottom: 16 }}>
          Report a bug, suggest a feature, point out an accessibility barrier, ask a question or flag missing docs.
        </Text>
        <FeedbackForm />
        <SavedBefore />
      </ScrollView>
    </View>
  );
}

/** Items from older versions that kept feedback in the app. Disappears once empty. */
function SavedBefore() {
  const t = useTheme();
  const table = useTable(LEGACY_FEEDBACK) as Record<string, LegacyFeedback>;
  const ids = Object.keys(table).sort((a, b) => Number(table[b].createdAt ?? 0) - Number(table[a].createdAt ?? 0));
  if (!ids.length) return null;
  return (
    <View style={{ marginTop: 28 }}>
      <SectionLabel>Saved before</SectionLabel>
      <Text style={{ color: t.muted, fontSize: 13, paddingHorizontal: 10, marginBottom: 4 }}>
        Feedback from an earlier version of the app. Open each on GitHub or remove it.
      </Text>
      {ids.map((id) => {
        const d = legacyToDraft(table[id]);
        return (
          <View
            key={id}
            style={{
              flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
              paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.border,
            }}
          >
            <Text numberOfLines={2} style={{ color: t.text, fontSize: 15, flexGrow: 1, flexShrink: 1, flexBasis: 200 }}>
              {d.title}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button label="Open on GitHub…" onPress={() => openUrl(issueUrl(d).url)} />
              <Button label="Remove" kind="danger" onPress={() => removeLegacyFeedback(id)} />
            </View>
          </View>
        );
      })}
    </View>
  );
}
