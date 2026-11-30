import React, { useMemo, useRef } from 'react';
import { PanResponder, Platform, Text, View } from 'react-native';
import { useTheme } from '@/ui/theme';
import { useEditor } from './EditorContext';

/**
 * ⋮⋮ handle: drag to move the block (and the blocks indented under it).
 * A tap without movement calls onTap (opens the block menu on desktop).
 */
export function DragHandle({ id, onTap, size = 24 }: { id: string; onTap?: () => void; size?: number }) {
  const t = useTheme();
  const editor = useEditor();
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  const moved = useRef(false);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          moved.current = false;
        },
        onPanResponderMove: (_, g) => {
          if (!moved.current && Math.abs(g.dx) + Math.abs(g.dy) > 4) {
            moved.current = true;
            editorRef.current.beginDrag(id, g.y0);
          }
          if (moved.current) editorRef.current.moveDrag(g.dy, g.moveY);
        },
        onPanResponderRelease: () => {
          if (moved.current) editorRef.current.endDrag(true);
          else onTapRef.current?.();
        },
        onPanResponderTerminate: () => {
          if (moved.current) editorRef.current.endDrag(false);
        },
      }),
    [id],
  );

  return (
    <View
      {...pan.panHandlers}
      accessibilityLabel="Drag to move block"
      style={[
        { width: size, height: size, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
        Platform.OS === 'web' ? ({ cursor: 'grab', userSelect: 'none', touchAction: 'none' } as any) : null,
      ]}
    >
      <Text style={{ color: t.faint, fontSize: 14, letterSpacing: -2 }}>⋮⋮</Text>
    </View>
  );
}
