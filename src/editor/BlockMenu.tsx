import { router } from 'expo-router';
import React, { createContext, useContext, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useRow } from 'tinybase/ui-react';
import { BlockType, getBlock, isTextType, moveBlock, trashBlock, trashBlocks, updateBlock } from '@/data/model';
import { langLabel } from '@/lib/codeLangs';
import { formatDue, isDateKey } from '@/lib/dueDate';
import { DuePicker, setDue } from '@/ui/DueDate';
import { usePageSpaceColor } from '@/ui/spaceColors';
import { ArrowIcon, BlockTypeIcon, CalendarIcon, CheckIcon, CodeIcon, IndentIcon, LinkIcon, OutdentIcon, PageIcon, ReorderIcon, TrashIcon, useIconScale } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { openLanguageMenu } from './CodeBlock';
import { BLOCK_OPTIONS, indent, moveBlocksBy } from './editor';
import { useMenuKeys } from './focus';
import { spaceKey } from '@/ui/primitives';
import { TableMenuItems } from './TableBlock';

type IconOf = (p: { size?: number; color: string }) => React.ReactElement;
type ItemProps = { label: string; icon?: IconOf; onPress: () => void; danger?: boolean; restore?: boolean };

/** Size of the icon in front of a menu row. */
const ICON = 18;
/** Width of the icon column (the widest face is the letters "H1"), so the labels line up. */
const ICON_COLUMN = 22;
/** Icons follow the system text size like the labels, but at most 1.5× so the menu keeps its shape. */
const MAX_SCALE = 1.5;
const Up: IconOf = (p) => <ArrowIcon dir="up" {...p} />;
const Down: IconOf = (p) => <ArrowIcon dir="down" {...p} />;
const MoveTo: IconOf = (p) => <ArrowIcon dir="up-right" {...p} />;
const typeIcon = (type: BlockType): IconOf => function TypeIcon(p) {
  return <BlockTypeIcon type={type} {...p} />;
};
const TYPE_ICONS = Object.fromEntries(BLOCK_OPTIONS.map((o) => [o.type, typeIcon(o.type)])) as Record<BlockType, IconOf>;

const CloseContext = createContext<(restore?: boolean) => void>(() => {});

const itemStyle = (t: ReturnType<typeof useTheme>) => ({ pressed, focused }: any) => ({
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  paddingHorizontal: 14,
  paddingVertical: 10,
  backgroundColor: pressed || focused ? t.hover : 'transparent',
  outlineStyle: 'none',
});

/** A menu row: runs its action, then closes the menu (restoring focus unless `restore` is false). */
function Item({ label, icon: Icon, onPress, danger, restore = true }: ItemProps) {
  const t = useTheme();
  const k = useIconScale(MAX_SCALE);
  const onClose = useContext(CloseContext);
  const run = () => {
    onPress();
    onClose(restore);
  };
  return (
    <Pressable accessibilityRole="menuitem" onPress={run} {...spaceKey(run)} style={itemStyle(t) as any}>
      {Icon && (
        <View style={{ width: Math.round(ICON_COLUMN * k), alignItems: 'center' }}>
          <Icon size={Math.round(ICON * k)} color={danger ? t.danger : t.muted} />
        </View>
      )}
      <Text style={{ color: danger ? t.danger : t.text, fontSize: 15, flexShrink: 1 }}>{label}</Text>
    </Pressable>
  );
}

function Label({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={{ color: t.muted, fontSize: 12, fontWeight: '600', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 2 }}>{children}</Text>;
}

/**
 * Block actions: due date (to-dos), language (code), turn into, move, indent, resize, delete (→ Trash).
 * Several blocks (a keyboard selection): move, indent, turn into, Move to…, delete.
 * Keyboard: opens focused on the first item; ↑/↓ (Home/End) move, Enter/Space pick, Esc closes.
 * `onClose(false)`: the action moved focus itself (don't restore it).
 */
export function BlockMenu({
  blockIds,
  onClose,
  onReorder,
  onSelect,
  onLink,
  onMoveTo,
  instant,
}: {
  blockIds: string[] | null;
  onClose: (restore?: boolean) => void;
  onReorder?: () => void;
  onSelect?: (id: string) => void;
  onLink?: (id: string) => void;
  /** "Move to…" for the selected blocks. */
  onMoveTo?: () => void;
  /**
   * No fade (opened from the keyboard): a fading-out Modal still traps focus, which would pull the
   * focus handed back to the page into the closing menu.
   */
  instant?: boolean;
}) {
  const t = useTheme();
  const iconK = useIconScale(MAX_SCALE);
  const blockId = blockIds?.length === 1 ? blockIds[0] : null;
  const many = !!blockIds && blockIds.length > 1;
  const row = useRow('blocks', blockId ?? '__none__');
  const type = row.type as BlockType | undefined;
  const spaceColor = usePageSpaceColor(row.pageId as string | undefined);
  // "Due date…" swaps the menu for the date picker in the same dialog.
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const picking = !!blockId && pickingFor === blockId;
  const due = String(row.due ?? '');
  const visible = many || (!!blockId && !!type);
  if (!visible && pickingFor) setPickingFor(null); // reopening the menu shows the menu again
  const cardRef = useRef<any>(null);
  useMenuKeys(visible, () => cardRef.current, () => onClose(), [picking, blockIds?.join()]);

  const textIds = many ? blockIds!.filter((id) => isTextType(getBlock(id)?.type ?? 'divider')) : [];

  return (
    <CloseContext.Provider value={onClose}>
    <Modal visible={visible} transparent animationType={instant ? 'none' : 'fade'} onRequestClose={() => onClose()}>
      <Pressable onPress={() => onClose()} tabIndex={-1} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
        <Pressable
          ref={cardRef}
          onPress={() => {}}
          tabIndex={-1}
          accessibilityRole="menu"
          accessibilityLabel={many ? `Actions for ${blockIds!.length} blocks` : 'Block menu'}
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 360, maxHeight: '85%', alignSelf: 'center', overflow: 'hidden', outlineStyle: 'none' } as any}
        >
          {many && (
            <ScrollView>
              <Label>{`${blockIds!.length} blocks`}</Label>
              <Item icon={Up} label="Move up" onPress={() => moveBlocksBy(blockIds!, -1)} />
              <Item icon={Down} label="Move down" onPress={() => moveBlocksBy(blockIds!, 1)} />
              <Item icon={IndentIcon} label="Indent" onPress={() => blockIds!.forEach((id) => indent(id, 1))} />
              <Item icon={OutdentIcon} label="Outdent" onPress={() => blockIds!.forEach((id) => indent(id, -1))} />
              {onMoveTo && <Item icon={MoveTo} label="Move to…" restore={false} onPress={onMoveTo} />}
              {textIds.length > 0 && (
                <>
                  <Label>Turn into</Label>
                  {BLOCK_OPTIONS.filter((o) => isTextType(o.type)).map((o) => (
                    <Item key={o.type} icon={TYPE_ICONS[o.type]} label={o.label} onPress={() => textIds.forEach((id) => updateBlock(id, { type: o.type }))} />
                  ))}
                </>
              )}
              <View style={{ height: 1, backgroundColor: t.border, marginVertical: 4 }} />
              <Item icon={TrashIcon} label="Delete (to Trash)" danger onPress={() => trashBlocks(blockIds!)} />
            </ScrollView>
          )}
          {blockId && type && picking && (
            <DuePicker
              value={due}
              color={spaceColor}
              onPick={(k) => {
                setDue(blockId, k);
                onClose();
              }}
            />
          )}
          {blockId && type && !picking && (
            <ScrollView>
              {type === 'page' && <Item icon={PageIcon} label="Open page" restore={false} onPress={() => router.push(`/page/${row.childPageId}` as any)} />}
              {type === 'task' && (
                <Pressable
                  accessibilityRole="menuitem"
                  onPress={() => setPickingFor(blockId)}
                  {...spaceKey(() => setPickingFor(blockId))}
                  style={itemStyle(t) as any}
                >
                  <View style={{ width: Math.round(ICON_COLUMN * iconK), alignItems: 'center' }}>
                    <CalendarIcon size={Math.round(ICON * iconK)} color={t.muted} />
                  </View>
                  <Text style={{ color: t.text, fontSize: 15, flexShrink: 1 }}>
                    {`Due date…${isDateKey(due) ? `  (${formatDue(due)})` : ''}`}
                  </Text>
                </Pressable>
              )}
              {type === 'code' && (
                // The language dropdown on the block (also its label, top right); the keyboard way to it.
                <Item icon={CodeIcon} label={`Language…  (${langLabel(row.lang)})`} restore={false} onPress={() => openLanguageMenu(blockId)} />
              )}
              {onLink && ((isTextType(type) && type !== 'code') || type === 'table') && <Item icon={LinkIcon} label="Link…" restore={false} onPress={() => onLink(blockId)} />}
              {onSelect && <Item icon={CheckIcon} label="Select" restore={false} onPress={() => onSelect(blockId)} />}
              {onMoveTo && <Item icon={MoveTo} label="Move to…" restore={false} onPress={onMoveTo} />}
              {onReorder && <Item icon={ReorderIcon} label="Drag to reorder" restore={false} onPress={onReorder} />}
              <Item icon={Up} label="Move up" onPress={() => moveBlock(blockId, -1)} />
              <Item icon={Down} label="Move down" onPress={() => moveBlock(blockId, 1)} />
              <Item icon={IndentIcon} label="Indent" onPress={() => indent(blockId, 1)} />
              <Item icon={OutdentIcon} label="Outdent" onPress={() => indent(blockId, -1)} />
              {type === 'image' && (
                <>
                  <Label>Image size</Label>
                  <View style={{ flexDirection: 'row', paddingHorizontal: 8 }}>
                    {[0.25, 0.5, 0.75, 1].map((w) => {
                      const run = () => {
                        updateBlock(blockId, { imageWidth: w });
                        onClose();
                      };
                      return (
                        <Pressable
                          key={w}
                          accessibilityRole="menuitem"
                          accessibilityLabel={`Image width ${w * 100}%`}
                          onPress={run}
                          {...spaceKey(run)}
                          style={({ focused }: any) => ({
                            flex: 1,
                            margin: 4,
                            paddingVertical: 8,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: focused ? t.accent : t.border,
                            backgroundColor: focused ? t.hover : 'transparent',
                            alignItems: 'center',
                            outlineStyle: 'none',
                          }) as any}
                        >
                          <Text style={{ color: t.text }}>{w * 100}%</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
              {type === 'table' && <TableMenuItems blockId={blockId} Item={Item} Label={Label} />}
              {isTextType(type) && (
                <>
                  <Label>Turn into</Label>
                  {BLOCK_OPTIONS.filter((o) => isTextType(o.type) && o.type !== type).map((o) => (
                    <Item key={o.type} icon={TYPE_ICONS[o.type]} label={o.label} onPress={() => updateBlock(blockId, { type: o.type })} />
                  ))}
                </>
              )}
              <View style={{ height: 1, backgroundColor: t.border, marginVertical: 4 }} />
              <Item icon={TrashIcon} label={type === 'page' ? 'Move page to Trash' : 'Delete (to Trash)'} danger onPress={() => trashBlock(blockId)} />
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    </Modal>
    </CloseContext.Provider>
  );
}
