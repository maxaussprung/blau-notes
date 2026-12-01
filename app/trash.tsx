import { router } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import {
  deleteBlockForever, deleteSpaceForever, emptyTrash, isPageAlive, restoreBlock, restoreSpace,
} from '@/data/model';
import { Header } from '@/ui/Header';
import { Button } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';

type Entry = { kind: 'block' | 'space'; id: string; label: string; where: string; at: number; pageId?: string };

const TYPE_LABEL: Record<string, string> = {
  page: '📄', image: '🖼 Image', table: '▦ Table', divider: '— Divider', code: '</> Code', task: '◎', todo: '☐',
};

export default function TrashScreen() {
  const t = useTheme();
  const blocks = useTable('blocks');
  const pages = useTable('pages');
  const spaces = useTable('spaces');
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  const title = (pageId: string) => String(pages[pageId]?.title || 'Untitled');
  const entries: Entry[] = [];
  for (const [id, s] of Object.entries(spaces)) {
    if (s.trashedAt) entries.push({ kind: 'space', id, label: `Space “${title(String(s.rootPageId))}”`, where: 'Space', at: Number(s.trashedAt) });
  }
  for (const [id, b] of Object.entries(blocks)) {
    if (!b.trashedAt) continue;
    // Only list items whose container still exists – items inside a trashed page come back with it.
    const pageId = String(b.pageId);
    if (!isPageAlive(pageId)) continue;
    const label =
      b.type === 'page'
        ? `📄 ${title(String(b.childPageId))}`
        : `${TYPE_LABEL[String(b.type)] ? TYPE_LABEL[String(b.type)] + ' ' : ''}${String(b.text ?? '').slice(0, 80)}`;
    entries.push({ kind: 'block', id, label: label.trim() || 'Empty block', where: title(pageId), at: Number(b.trashedAt), pageId });
  }
  entries.sort((a, b) => b.at - a.at);

  return (
    <View style={{ flex: 1 }}>
      <Header
        title="Trash"
        right={
          entries.length > 0 ? (
            confirmEmpty ? (
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Button label="Cancel" onPress={() => setConfirmEmpty(false)} />
                <Button label="Delete all forever" kind="danger" onPress={() => { emptyTrash(); setConfirmEmpty(false); }} />
              </View>
            ) : (
              <Button label="Empty trash" onPress={() => setConfirmEmpty(true)} />
            )
          ) : null
        }
      />
      <ScrollView contentContainerStyle={{ padding: 20, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Trash</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, marginBottom: 16 }}>
          Deleted pages, blocks and spaces. Restoring puts them back where they were, with everything inside.
        </Text>
        {entries.length === 0 && <Text style={{ color: t.muted, fontSize: 15, marginTop: 24 }}>Trash is empty.</Text>}
        {entries.map((e) => (
          <View
            key={e.kind + e.id}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.border, flexWrap: 'wrap' }}
          >
            <View style={{ flex: 1, minWidth: 180 }}>
              <Text numberOfLines={1} style={{ color: t.text, fontSize: 15 }}>{e.label}</Text>
              <Text style={{ color: t.muted, fontSize: 12 }}>
                {e.kind === 'block' ? `in ${e.where} · ` : ''}
                {new Date(e.at).toLocaleString()}
              </Text>
            </View>
            <Button
              label="Restore"
              onPress={() => {
                if (e.kind === 'space') restoreSpace(e.id);
                else {
                  restoreBlock(e.id);
                  if (e.pageId) router.push(`/page/${e.pageId}` as any);
                }
              }}
            />
            <Button label="Delete" kind="danger" onPress={() => (e.kind === 'space' ? deleteSpaceForever(e.id) : deleteBlockForever(e.id))} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
