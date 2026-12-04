import React, { useRef } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { LEGACY_FEEDBACK, LegacyFeedback, legacyToDraft, removeLegacyFeedback } from '@/data/legacyFeedback';
import { issueUrl } from '@/lib/issues';
import { openUrl } from '@/lib/openUrl';
import { comboText } from '@/lib/shortcuts';
import { Dialog, DIALOG_COLUMNS } from './Dialog';
import { FeedbackForm } from './FeedbackForm';
import { Button, SectionLabel } from './primitives';
import { useTheme } from './theme';

/**
 * Feedback: a dialog over the current page like Keyboard shortcuts (sidebar row, ⌘/Ctrl+Shift+I, Send Feedback… in
 * the desktop menu, the /feedback link). The form opens a prefilled GitHub issue; nothing is kept in the app.
 * "Include this page's content" refers to the page open underneath.
 */
export function FeedbackModal({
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
  const titleRef = useRef<any>(null);
  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      title="Feedback"
      subtitle={Platform.OS === 'web' ? `Open and close this form from anywhere with ${comboText(['Mod', 'Shift', 'I'])}.` : undefined}
      maxWidth={560}
      fallbackFocus={fallbackFocus}
      // Like the shortcuts search: straight into the title on wide screens; on phones the keyboard waits for a tap.
      initialFocus={Platform.OS === 'web' && width >= DIALOG_COLUMNS ? () => titleRef.current : undefined}
    >
      <Text style={{ color: t.muted, fontSize: 14, marginTop: 14, marginBottom: 12 }}>
        Report a bug, suggest a feature, point out an accessibility barrier, ask a question or flag missing docs.
      </Text>
      {visible && <FeedbackForm titleRef={titleRef} onOpened={onClose} onCancel={onClose} />}
      <EarlierFeedback />
    </Dialog>
  );
}

/** Items from older versions that kept feedback in the app (src/data/legacyFeedback.ts). Nothing when there are none. */
function EarlierFeedback() {
  const t = useTheme();
  const table = useTable(LEGACY_FEEDBACK) as Record<string, LegacyFeedback>;
  const ids = Object.keys(table).sort((a, b) => Number(table[b].createdAt ?? 0) - Number(table[a].createdAt ?? 0));
  if (!ids.length) return null;
  return (
    <View style={{ marginTop: 20 }}>
      <SectionLabel>Earlier feedback</SectionLabel>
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
