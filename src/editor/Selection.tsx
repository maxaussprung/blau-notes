import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { allPages, expandSelection, getBlock, moveBlocksToPage, pagePath, trashBlocks, turnIntoPage } from '@/data/model';
import { Button } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';
import { type LinkOption } from '@/lib/linkOptions';
import { SearchMenu } from './LinkPicker';
import { type Anchor } from './Floating';

const blocks = (n: number) => (n === 1 ? '1 block' : `${n} blocks`);

/** Bar shown while blocks are selected: Move to… (incl. a new page) · Delete · Cancel. */
export function SelectionBar({
  selected,
  floating,
  onDone,
  onMoveTo,
  nameRequest = 0,
}: {
  selected: string[];
  floating: boolean;
  onDone: (message?: string) => void;
  /** Opens the "Move to…" dropdown (MovePrompt, floating under the selection). */
  onMoveTo: () => void;
  /** Bumped by "New sub-page here" in that dropdown: name the new page here. */
  nameRequest?: number;
}) {
  const t = useTheme();
  const [naming, setNaming] = useState<string | null>(null);
  const count = selected.length;

  const seenName = useRef(nameRequest);
  useEffect(() => {
    if (nameRequest !== seenName.current) {
      const first = getBlock(expandSelection(selected)[0] ?? '');
      setNaming((first?.text ?? '').split('\n')[0].replace(/[#*_`>~]/g, '').trim().slice(0, 60));
    }
    seenName.current = nameRequest;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nameRequest]);

  const create = () => {
    turnIntoPage(selected, naming ?? '');
    onDone(`Moved ${blocks(expandSelection(selected).length)} into a new page.`);
  };

  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          backgroundColor: t.card,
          borderColor: t.border,
        },
        floating
          ? {
              position: 'absolute',
              bottom: 20,
              alignSelf: 'center',
              borderWidth: 1,
              borderRadius: 10,
              shadowColor: '#000',
              shadowOpacity: 0.18,
              shadowRadius: 12,
              elevation: 6,
              maxWidth: 720,
            }
          : { borderTopWidth: 1 },
      ]}
    >
      {naming === null ? (
        <>
          <Text style={{ color: t.text, fontSize: 14, fontWeight: '600', marginRight: 4 }}>
            {count ? `${count} selected` : 'Tap blocks to select'}
          </Text>
          {count > 0 && <Button label="Move to…" onPress={onMoveTo} />}
          {count > 0 && <Button label="Delete" kind="danger" onPress={() => { trashBlocks(selected); onDone(`Moved ${blocks(count)} to the Trash.`); }} />}
          <Button label={count ? 'Cancel' : 'Done'} onPress={() => onDone()} />
        </>
      ) : (
        <>
          <Text style={{ color: t.text, fontSize: 14 }}>New page:</Text>
          <TextInput
            autoFocus
            value={naming}
            onChangeText={setNaming}
            onSubmitEditing={create}
            placeholder="Untitled"
            placeholderTextColor={t.faint}
            style={[
              { minWidth: 180, flexGrow: 1, color: t.text, fontSize: 14, borderWidth: 1, borderColor: t.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
            ]}
          />
          <Button label="Create page" kind="primary" onPress={create} />
          <Button label="Back" onPress={() => setNaming(null)} />
        </>
      )}
    </View>
  );
}

/**
 * "Move to…": the link dropdown (header MOVE TO), floating under the last selected block. Pages of
 * every space match on their path, except this page and the selected sub-pages (and theirs); the last
 * row makes a new sub-page here with the blocks (named in the selection bar).
 */
export function MovePrompt({
  pageId,
  selected,
  onDone,
  onNewPage,
  onClose,
  anchor,
  dx,
}: {
  pageId: string;
  selected: string[];
  onDone: (message?: string) => void;
  onNewPage: () => void;
  onClose: () => void;
  /** Under the last selected block, `dx` in (the first one's indent). */
  anchor: Anchor;
  dx: number;
}) {
  const options = (query: string): LinkOption[] => {
    const q = query.trim().toLowerCase();
    const moved = expandSelection(selected).map((id) => getBlock(id)?.childPageId).filter(Boolean) as string[];
    const pages = allPages()
      .filter((p) => p.id !== pageId && p.path.join(' / ').toLowerCase().includes(q))
      .filter((p) => !moved.length || !pagePath(p.id).some((id) => moved.includes(id)))
      .slice(0, 8);
    return [
      ...pages.map((p): LinkOption => ({ kind: 'page', id: p.id, title: p.path[p.path.length - 1], path: p.path, spaceId: p.spaceId })),
      { kind: 'new', label: 'New sub-page here', hint: 'With the selected blocks' },
    ];
  };

  const pick = (o: LinkOption) => {
    if (o.kind === 'new') return onNewPage();
    if (o.kind !== 'page') return;
    const n = selected.length;
    const ok = moveBlocksToPage(selected, o.id);
    onDone(ok ? `Moved ${blocks(n)} to “${o.title}”.` : 'A page can’t be moved into itself or one of its sub-pages.');
  };

  return (
    <SearchMenu
      header="MOVE TO"
      placeholder="Search pages"
      hint="Arrow keys choose, Enter or Tab moves the blocks, Escape cancels"
      options={options}
      onPick={pick}
      onClose={onClose}
      place={{ anchor, dx }}
    />
  );
}
