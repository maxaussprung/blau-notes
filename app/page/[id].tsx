import { router, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useEffectEvent } from 'react';
import { Text, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { isPageAlive, pagePath, spaceOf } from '@/data/model';
import { PageEditor } from '@/editor/PageEditor';
import { Header } from '@/ui/Header';
import { Button } from '@/ui/primitives';
import { useShell } from '@/ui/shell';
import { useTheme } from '@/ui/theme';

export default function PageScreen() {
  const t = useTheme();
  const { id, block, focusTitle } = useLocalSearchParams<{ id: string; block?: string; focusTitle?: string }>();
  const { setCurrentSpaceId, currentSpaceId } = useShell();
  // Re-evaluate liveness when the structure changes (e.g. the page gets trashed).
  useTable('pages');
  useTable('blocks');
  useTable('spaces');
  const alive = isPageAlive(id);
  const space = spaceOf(id);

  // Follow the page into its space when the page (or its space) changes – not when the user picks another
  // space in the switcher while this page is open.
  const followSpace = useEffectEvent((s: string) => {
    if (s !== currentSpaceId) setCurrentSpaceId(s);
  });
  useEffect(() => {
    if (space) followSpace(space);
  }, [space]);

  if (!alive) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Not found" />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
          <Text style={{ color: t.muted, fontSize: 15, textAlign: 'center' }}>This page doesn’t exist or is in the Trash.</Text>
          <Button label="Open Trash" onPress={() => router.replace('/trash' as any)} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Header path={pagePath(id)} />
      <PageEditor key={id} pageId={id} focusBlockId={block} focusTitle={focusTitle === '1'} />
    </View>
  );
}
