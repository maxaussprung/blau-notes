import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import {
  type BlockType, deleteBlockForever, deleteSpaceForever, emptyTrash, isPageAlive, restoreBlock, restoreSpace,
} from '@/data/model';
import { Header } from '@/ui/Header';
import { BlockTypeIcon, HomeIcon, useIconScale } from '@/ui/icons';
import { Confirm, ConfirmDialog } from '@/ui/ConfirmDialog';
import { Button } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';

type Entry = {
  kind: 'block' | 'space';
  id: string;
  label: string;
  /** Block type, shown as its icon in front of the label (a space shows the house). */
  type?: BlockType;
  where: string;
  at: number;
  pageId?: string;
  isPage?: boolean;
  title?: string;
};

/** Blocks without text of their own are named by their type (the icon in front shows the type of every row). */
const TYPE_LABEL: Record<string, string> = { image: 'Image', table: 'Table', divider: 'Divider', code: 'Code' };

export default function TrashScreen() {
  const t = useTheme();
  const iconK = useIconScale(); // like the labels
  const blocks = useTable('blocks');
  const pages = useTable('pages');
  const spaces = useTable('spaces');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // After "Delete forever" the button is gone: focus the item now in its place (else the last one, else the heading).
  const focusIndex = useRef(0);
  const headingRef = useRef<any>(null);
  const focusAfterDelete = () => {
    const restores = document.querySelectorAll('[id^="trash-restore-"]');
    return restores[Math.min(focusIndex.current, restores.length - 1)] ?? headingRef.current;
  };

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
        ? title(String(b.childPageId))
        : String(b.text ?? '').slice(0, 80).trim() || TYPE_LABEL[String(b.type)] || '';
    entries.push({
      kind: 'block',
      id,
      label: label.trim() || 'Empty block',
      type: String(b.type) as BlockType,
      where: title(pageId),
      at: Number(b.trashedAt),
      pageId,
      isPage: b.type === 'page',
      title: b.type === 'page' ? title(String(b.childPageId)) : undefined,
    });
  }
  entries.sort((a, b) => b.at - a.at);

  return (
    <View style={{ flex: 1 }}>
      <Header
        title="Trash"
        right={
          entries.length > 0 ? (
            <Button
              label="Empty trash"
              onPress={() => {
                focusIndex.current = 0;
                setConfirm({
                  title: 'Empty the Trash?',
                  message: `${describeAll(entries)} will be deleted forever${entries.some((e) => e.kind === 'space' || e.isPage) ? ', with everything inside' : ''}. This can’t be undone.`,
                  confirmLabel: 'Delete all forever',
                  onConfirm: emptyTrash,
                });
              }}
            />
          ) : null
        }
      />
      <ScrollView contentContainerStyle={{ padding: 20, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        <View ref={headingRef} tabIndex={-1} style={{ outlineStyle: 'none' } as any}>
          <Text role="heading" aria-level={1} style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Trash</Text>
        </View>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, marginBottom: 16 }}>
          Deleted pages, blocks and spaces. Restoring puts them back where they were, with everything inside.
        </Text>
        {entries.length === 0 && <Text style={{ color: t.muted, fontSize: 15, marginTop: 24 }}>Trash is empty.</Text>}
        {entries.map((e, i) => (
          <View
            key={e.kind + e.id}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.border, flexWrap: 'wrap' }}
          >
            <View style={{ flex: 1, minWidth: 180, flexDirection: 'row', gap: 8 }}>
              {/* Fixed-width column, centred on the label's line. */}
              <View style={{ width: Math.round(20 * iconK), height: Math.round(20 * iconK), alignItems: 'center', justifyContent: 'center' }}>
                {e.kind === 'space' ? (
                  <HomeIcon size={Math.round(16 * iconK)} color={t.muted} />
                ) : (
                  <BlockTypeIcon type={e.type ?? 'text'} size={Math.round(16 * iconK)} color={t.muted} />
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 15 }}>{e.label}</Text>
                <Text style={{ color: t.muted, fontSize: 12 }}>
                  {e.kind === 'block' ? `in ${e.where} · ` : ''}
                  {new Date(e.at).toLocaleString()}
                </Text>
              </View>
            </View>
            <Button
              label="Restore"
              a11yLabel={`Restore ${e.label}`}
              nativeID={`trash-restore-${e.kind}-${e.id}`}
              onPress={() => {
                focusIndex.current = i;
                if (e.kind === 'space') restoreSpace(e.id);
                else {
                  restoreBlock(e.id);
                  if (e.pageId) router.push(`/page/${e.pageId}` as any);
                }
              }}
            />
            <Button
              label="Delete forever"
              a11yLabel={`Delete ${e.label} forever`}
              kind="danger"
              onPress={() => {
                focusIndex.current = i;
                setConfirm({
                  title: 'Delete forever?',
                  message: `${describeOne(e)} will be deleted forever${e.kind === 'space' || e.isPage ? ', with everything inside' : ''}. This can’t be undone.`,
                  confirmLabel: 'Delete forever',
                  onConfirm: () => (e.kind === 'space' ? deleteSpaceForever(e.id) : deleteBlockForever(e.id)),
                });
              }}
            />
          </View>
        ))}
      </ScrollView>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} fallbackFocus={focusAfterDelete} />
    </View>
  );
}

function describeOne(e: Entry): string {
  if (e.kind === 'space') return e.label;
  if (e.isPage) return `The page “${e.title}”`;
  return e.label === 'Empty block' ? 'This empty block' : `“${e.label}”`;
}

function describeAll(entries: Entry[]): string {
  if (entries.length === 1) return describeOne(entries[0]);
  const n = (k: number, one: string, many: string) => (k ? [`${k} ${k === 1 ? one : many}`] : []);
  const spaces = entries.filter((e) => e.kind === 'space').length;
  const pages = entries.filter((e) => e.isPage).length;
  const blocks = entries.length - spaces - pages;
  const parts = [...n(spaces, 'space', 'spaces'), ...n(pages, 'page', 'pages'), ...n(blocks, 'block', 'blocks')];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `All ${entries.length} items (${list})`;
}
