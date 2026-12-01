import * as Clipboard from 'expo-clipboard';
import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import {
  contextLine, deleteFeedback, Feedback, FeedbackKind, FeedbackStatus, feedbackToMarkdown, issueUrl, KIND_LABEL,
  parseContext, STATUS_LABEL, updateFeedback,
} from '@/data/feedback';
import { isDesktopApp, openUrl } from '@/lib/openUrl';
import { Header } from '@/ui/Header';
import { Button } from '@/ui/primitives';
import { useShell } from '@/ui/shell';
import { useTheme } from '@/ui/theme';

const FILTERS: (FeedbackStatus | 'all')[] = ['open', 'handed-off', 'done', 'all'];

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** An issue tracker for ideas captured while using the app, exportable as a brief for coding agents. */
export default function FeedbackScreen() {
  const t = useTheme();
  const { openCapture } = useShell();
  const table = useTable('feedback') as unknown as Record<string, Feedback>;
  const [filter, setFilter] = useState<FeedbackStatus | 'all'>('open');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const ids = Object.keys(table)
    // The item being edited stays visible even if its status changes.
    .filter((id) => filter === 'all' || table[id].status === filter || id === expanded)
    .sort((a, b) => table[b].createdAt - table[a].createdAt);
  const openIds = Object.keys(table)
    .filter((id) => table[id].status === 'open')
    .sort((a, b) => table[a].createdAt - table[b].createdAt);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2500);
  };

  async function exportOpen(how: 'copy' | 'share' | 'download') {
    if (!openIds.length) return flash('No open items to export.');
    const md = feedbackToMarkdown(openIds);
    if (how === 'copy') {
      await Clipboard.setStringAsync(md);
      flash(`Copied ${openIds.length} item(s) – paste into your agent.`);
    } else if (how === 'download') {
      download(`notes-feedback-${new Date().toISOString().slice(0, 10)}.md`, md);
      flash('Downloaded.');
    } else {
      await Share.share({ message: md });
    }
  }

  function markHandedOff() {
    openIds.forEach((id) => updateFeedback(id, { status: 'handed-off' }));
    flash('Marked as handed off.');
  }

  return (
    <View style={{ flex: 1 }}>
      <Header title="Feedback" right={<Button label="💡 New" kind="primary" onPress={openCapture} />} />
      <ScrollView contentContainerStyle={{ padding: 20, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Feedback</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          Ideas, layout changes and bugs you noticed while using the app. Export the open ones as a Markdown brief and hand
          it to a coding agent.
        </Text>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          <Button label={`📋 Copy ${openIds.length} open for agent`} onPress={() => exportOpen('copy')} />
          {Platform.OS !== 'web' ? (
            <Button label="↗︎ Share" onPress={() => exportOpen('share')} />
          ) : !isDesktopApp ? (
            <Button label="⬇︎ Download .md" onPress={() => exportOpen('download')} />
          ) : null}
          {openIds.length > 0 && <Button label="Mark open as handed off" onPress={markHandedOff} />}
        </View>
        {!!notice && <Text style={{ color: t.accent, marginTop: 8, fontSize: 13 }}>{notice}</Text>}

        <View style={{ flexDirection: 'row', gap: 6, marginTop: 18, marginBottom: 6, flexWrap: 'wrap' }}>
          {FILTERS.map((f) => (
            <Pressable
              key={f}
              onPress={() => setFilter(f)}
              style={{
                paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1,
                borderColor: filter === f ? t.accent : t.border, backgroundColor: filter === f ? t.accentSoft : 'transparent',
              }}
            >
              <Text style={{ color: t.text, fontSize: 13 }}>{f === 'all' ? 'All' : STATUS_LABEL[f]}</Text>
            </Pressable>
          ))}
        </View>

        {ids.length === 0 && (
          <Text style={{ color: t.faint, fontSize: 15, marginTop: 20 }}>
            Nothing here. Use 💡 in the sidebar{Platform.OS === 'web' ? ' or ⌘/Ctrl+Shift+I' : ''} whenever an idea comes up.
          </Text>
        )}

        {ids.map((id) => {
          const f = table[id];
          const ctx = parseContext(f.context);
          const isOpen = expanded === id;
          return (
            <View key={id} style={{ borderBottomWidth: 1, borderBottomColor: t.border, paddingVertical: 10 }}>
              <Pressable onPress={() => setExpanded(isOpen ? null : id)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <Text style={{ fontSize: 13, color: t.muted, width: 86 }}>{KIND_LABEL[f.kind]}</Text>
                <Text
                  numberOfLines={isOpen ? undefined : 1}
                  style={{ flex: 1, color: f.status === 'done' ? t.muted : t.text, fontSize: 15, textDecorationLine: f.status === 'done' ? 'line-through' : 'none' }}
                >
                  {f.title || '(untitled)'}
                </Text>
                {!!f.issueUrl && (
                  <Text style={{ color: t.accent, fontSize: 12 }} onPress={() => openUrl(f.issueUrl!)}>
                    {issueLabel(f.issueUrl)}
                  </Text>
                )}
                <Text style={{ color: t.faint, fontSize: 12 }}>{STATUS_LABEL[f.status]}</Text>
              </Pressable>
              {isOpen && (
                <View style={{ marginTop: 10, gap: 10 }}>
                  <TextInput
                    value={f.title}
                    onChangeText={(v) => updateFeedback(id, { title: v })}
                    placeholder="Title"
                    placeholderTextColor={t.faint}
                    style={{ color: t.text, fontSize: 15, borderWidth: 1, borderColor: t.border, borderRadius: 6, padding: 8 }}
                  />
                  <TextInput
                    value={f.body}
                    onChangeText={(v) => updateFeedback(id, { body: v })}
                    placeholder="Details"
                    placeholderTextColor={t.faint}
                    multiline
                    style={{ color: t.text, fontSize: 14, borderWidth: 1, borderColor: t.border, borderRadius: 6, padding: 8, minHeight: 80, textAlignVertical: 'top' }}
                  />
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button label="↗︎ Open as GitHub issue" onPress={() => openUrl(issueUrl(id))} />
                    <TextInput
                      value={f.issueUrl ?? ''}
                      onChangeText={(v) => {
                        const url = v.trim();
                        // A complete issue link means it's been handed off.
                        const linked = /\/issues\/\d+/.test(url);
                        updateFeedback(id, { issueUrl: url, status: linked && f.status === 'open' ? 'handed-off' : f.status });
                      }}
                      placeholder="Paste the issue link here"
                      placeholderTextColor={t.faint}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{ flex: 1, minWidth: 200, color: t.text, fontSize: 13, borderWidth: 1, borderColor: t.border, borderRadius: 6, padding: 8 }}
                    />
                  </View>
                  {ctx && (
                    <Text style={{ color: t.faint, fontSize: 12 }}>
                      Captured: {contextLine(ctx)}
                    </Text>
                  )}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {(Object.keys(KIND_LABEL) as FeedbackKind[]).map((k) => (
                      <Pressable
                        key={k}
                        onPress={() => updateFeedback(id, { kind: k })}
                        style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: f.kind === k ? t.accent : t.border }}
                      >
                        <Text style={{ color: t.text, fontSize: 12 }}>{KIND_LABEL[k]}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {(Object.keys(STATUS_LABEL) as FeedbackStatus[]).map((s) => (
                      <Button key={s} label={(f.status === s ? '● ' : '') + STATUS_LABEL[s]} onPress={() => updateFeedback(id, { status: s })} />
                    ))}
                    <Button
                      label="Copy this one"
                      onPress={async () => {
                        await Clipboard.setStringAsync(feedbackToMarkdown([id]));
                        flash('Copied.');
                      }}
                    />
                    <Button label="Delete" kind="danger" onPress={() => deleteFeedback(id)} />
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** "https://github.com/o/r/issues/12" → "#12" */
function issueLabel(url: string) {
  const m = url.match(/\/issues\/(\d+)/);
  return m ? `#${m[1]}` : 'issue';
}
