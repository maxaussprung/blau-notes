import { router } from 'expo-router';
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useRow } from 'tinybase/ui-react';
import { BlockType, isTextType, moveBlock, trashBlock, updateBlock } from '@/data/model';
import { formatDue, isDateKey } from '@/lib/dueDate';
import { DuePicker, setDue } from '@/ui/DueDate';
import { usePageSpaceColor } from '@/ui/spaceColors';
import { useTheme } from '@/ui/theme';
import { BLOCK_OPTIONS, indent } from './editor';
import { TableMenuItems } from './TableBlock';

/** Block actions: due date (to-dos), turn into, move, indent, resize, delete (→ Trash). */
export function BlockMenu({
  blockId,
  onClose,
  onReorder,
  onSelect,
  onLink,
}: {
  blockId: string | null;
  onClose: () => void;
  onReorder?: () => void;
  onSelect?: (id: string) => void;
  onLink?: (id: string) => void;
}) {
  const t = useTheme();
  const row = useRow('blocks', blockId ?? '__none__');
  const type = row.type as BlockType | undefined;
  const spaceColor = usePageSpaceColor(row.pageId as string | undefined);
  // "Due date…" swaps the menu for the date picker in the same dialog.
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const picking = !!blockId && pickingFor === blockId;
  const due = String(row.due ?? '');

  const Item = ({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) => (
    <Pressable
      onPress={() => {
        onPress();
        onClose();
      }}
      style={({ pressed }) => ({ paddingHorizontal: 14, paddingVertical: 10, backgroundColor: pressed ? t.hover : 'transparent' })}
    >
      <Text style={{ color: danger ? t.danger : t.text, fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
  const Label = ({ children }: { children: string }) => (
    <Text style={{ color: t.muted, fontSize: 12, fontWeight: '600', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 2 }}>{children}</Text>
  );

  return (
    <Modal visible={!!blockId && !!type} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
        <Pressable
          onPress={() => {}}
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 360, maxHeight: '85%', alignSelf: 'center', overflow: 'hidden' }}
        >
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
              {type === 'page' && <Item label="📄  Open page" onPress={() => router.push(`/page/${row.childPageId}` as any)} />}
              {type === 'task' && (
                <Pressable
                  onPress={() => setPickingFor(blockId)}
                  style={({ pressed }) => ({ paddingHorizontal: 14, paddingVertical: 10, backgroundColor: pressed ? t.hover : 'transparent' })}
                >
                  <Text style={{ color: t.text, fontSize: 15 }}>
                    {`📅  Due date…${isDateKey(due) ? `  (${formatDue(due)})` : ''}`}
                  </Text>
                </Pressable>
              )}
              {onLink && isTextType(type) && type !== 'code' && Item({ label: '🔗  Link…', onPress: () => onLink(blockId) })}
              {onSelect && <Item label="☑︎  Select" onPress={() => onSelect(blockId)} />}
              {onReorder && <Item label="⇅  Drag to reorder" onPress={onReorder} />}
              <Item label="↑  Move up" onPress={() => moveBlock(blockId, -1)} />
              <Item label="↓  Move down" onPress={() => moveBlock(blockId, 1)} />
              <Item label="⇥  Indent" onPress={() => indent(blockId, 1)} />
              <Item label="⇤  Outdent" onPress={() => indent(blockId, -1)} />
              {type === 'image' && (
                <>
                  <Label>Image size</Label>
                  <View style={{ flexDirection: 'row', paddingHorizontal: 8 }}>
                    {[0.25, 0.5, 0.75, 1].map((w) => (
                      <Pressable
                        key={w}
                        onPress={() => {
                          updateBlock(blockId, { imageWidth: w });
                          onClose();
                        }}
                        style={{ flex: 1, margin: 4, paddingVertical: 8, borderRadius: 6, borderWidth: 1, borderColor: t.border, alignItems: 'center' }}
                      >
                        <Text style={{ color: t.text }}>{w * 100}%</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
              {type === 'table' && <TableMenuItems blockId={blockId} Item={Item} Label={Label} />}
              {isTextType(type) && (
                <>
                  <Label>Turn into</Label>
                  {BLOCK_OPTIONS.filter((o) => isTextType(o.type) && o.type !== type).map((o) => (
                    <Item key={o.type} label={`${o.icon}   ${o.label}`} onPress={() => updateBlock(blockId, { type: o.type })} />
                  ))}
                </>
              )}
              <View style={{ height: 1, backgroundColor: t.border, marginVertical: 4 }} />
              <Item label={type === 'page' ? '🗑  Move page to Trash' : '🗑  Delete (to Trash)'} danger onPress={() => trashBlock(blockId)} />
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
