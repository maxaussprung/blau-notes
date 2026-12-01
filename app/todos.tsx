import { router } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, ScrollView, Switch, Text, useColorScheme, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { isPageAlive, liveSpaceIds, pagePath, updateBlock } from '@/data/model';
import { store } from '@/data/store';
import { InlineMarkdown } from '@/lib/markdown';
import { Header } from '@/ui/Header';
import { resolveSpaceColor } from '@/ui/spaceColors';
import { useTheme } from '@/ui/theme';

type Item = { id: string; text: string; checked: boolean; pageId: string };

/** All space checkboxes from every space, grouped by space and page. */
export default function TodosScreen() {
  const t = useTheme();
  const blocks = useTable('blocks');
  const pages = useTable('pages');
  const spaces = useTable('spaces');
  const dark = useColorScheme() === 'dark';
  const [showDone, setShowDone] = useState(false);

  const bySpace = new Map<string, Map<string, Item[]>>();
  let open = 0;
  let done = 0;
  for (const [id, b] of Object.entries(blocks)) {
    if (b.type !== 'task' || b.trashedAt) continue;
    const pageId = String(b.pageId);
    if (!isPageAlive(pageId)) continue;
    b.checked ? done++ : open++;
    if (b.checked && !showDone) continue;
    const spaceId = String(pages[pageId]?.spaceId ?? '');
    if (!bySpace.has(spaceId)) bySpace.set(spaceId, new Map());
    const byPage = bySpace.get(spaceId)!;
    if (!byPage.has(pageId)) byPage.set(pageId, []);
    byPage.get(pageId)!.push({ id, text: String(b.text ?? ''), checked: !!b.checked, pageId });
  }
  for (const byPage of bySpace.values())
    for (const list of byPage.values()) list.sort((a, b) => Number(blocks[a.id].order) - Number(blocks[b.id].order));

  const spaceOrder = liveSpaceIds();
  const title = (pageId: string) => String(pages[pageId]?.title || 'Untitled');

  return (
    <View style={{ flex: 1 }}>
      <Header
        title="To-dos"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: t.muted, fontSize: 13 }}>Show completed ({done})</Text>
            <Switch value={showDone} onValueChange={setShowDone} trackColor={{ true: t.accent }} />
          </View>
        }
      />
      <ScrollView contentContainerStyle={{ padding: 20, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>To-dos</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, marginBottom: 16 }}>
          {open} open · Space checkboxes from all your pages. Add one on any page with “/space” or “() ”.
        </Text>
        {bySpace.size === 0 && (
          <Text style={{ color: t.muted, fontSize: 15, marginTop: 24 }}>Nothing to do{done && !showDone ? ' – all done 🎉' : ''}.</Text>
        )}
        {spaceOrder
          .filter((s) => bySpace.has(s))
          .map((spaceId) => {
            const root = String(store.getCell('spaces', spaceId, 'rootPageId'));
            const color = resolveSpaceColor(spaces[spaceId]?.color, dark);
            return (
              <View key={spaceId} style={{ marginBottom: 20 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
                  <Text style={{ color, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                    {title(root)}
                  </Text>
                </View>
                {[...bySpace.get(spaceId)!.entries()].map(([pageId, items]) => (
                  <View key={pageId} style={{ marginBottom: 10 }}>
                    <Pressable onPress={() => router.push(`/page/${pageId}` as any)}>
                      <Text style={{ color: t.muted, fontSize: 13, marginBottom: 2 }}>
                        📄 {pagePath(pageId).slice(1).map(title).join(' / ') || title(pageId)}
                      </Text>
                    </Pressable>
                    {items.map((it) => (
                      <View key={it.id} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 5 }}>
                        <Pressable hitSlop={8} onPress={() => updateBlock(it.id, { checked: !it.checked })} style={{ paddingTop: 3, paddingRight: 10 }}>
                          <View
                            style={{
                              width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: color,
                              backgroundColor: it.checked ? color : 'transparent', alignItems: 'center', justifyContent: 'center',
                            }}
                          >
                            {it.checked && <Text style={{ color: t.onSpace, fontSize: 12, lineHeight: 14, fontWeight: '700' }}>✓</Text>}
                          </View>
                        </Pressable>
                        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/page/${pageId}?block=${it.id}` as any)}>
                          <InlineMarkdown
                            text={it.text || 'Untitled to-do'}
                            theme={t}
                            style={{
                              color: it.checked ? t.muted : t.text,
                              fontSize: 16,
                              lineHeight: 24,
                              textDecorationLine: it.checked ? 'line-through' : 'none',
                            }}
                          />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            );
          })}
      </ScrollView>
    </View>
  );
}
