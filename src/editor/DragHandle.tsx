import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { PanResponder, Platform, View } from 'react-native';
import { GripIcon } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { useEditor } from './EditorContext';
import { mouseReleased, moveMayClaim } from './mouseButtons';

/**
 * Drag handle (a grip of six dots): drag to move the block (and the blocks indented under it).
 * A tap without movement calls onTap (opens the block menu on desktop).
 * `drawn = false` leaves the grip out while the handle is invisible (the desktop gutter of a row that
 * isn't hovered): every block row has a handle, so its target stays, but its dots aren't mounted.
 */
export function DragHandle({ id, onTap, size = 24, drawn = true }: { id: string; onTap?: () => void; size?: number; drawn?: boolean }) {
  const t = useTheme();
  const editor = useEditor();
  const editorRef = useRef(editor);
  const onTapRef = useRef(onTap);
  // Latest values for the (stable) gesture handlers below; they only run in pointer events.
  useLayoutEffect(() => {
    editorRef.current = editor;
    onTapRef.current = onTap;
  });
  const moved = useRef(false);
  // The press ended without the responder system noticing (mouse button already up).
  const ended = useRef(false);
  const viewRef = useRef<any>(null);

  const pan = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- create() only stores these callbacks; the refs are read later, in gesture events, never during render
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        // Only a press that started on this handle drags: hovering with no button held, or a
        // marquee / text selection passing over it with the button held, never does.
        onMoveShouldSetPanResponder: () => moveMayClaim(viewRef.current),
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          moved.current = false;
          ended.current = false;
        },
        onPanResponderMove: (_, g) => {
          if (ended.current) return;
          if (mouseReleased()) {
            // The mouseup was missed: drop where the button was let go.
            ended.current = true;
            if (moved.current) editorRef.current.endDrag(true);
            return;
          }
          if (!moved.current && Math.abs(g.dx) + Math.abs(g.dy) > 4) {
            moved.current = true;
            editorRef.current.beginDrag(id, g.y0);
          }
          if (moved.current) editorRef.current.moveDrag(g.dy, g.moveY, g.moveX);
        },
        onPanResponderRelease: () => {
          if (ended.current) return;
          if (moved.current) editorRef.current.endDrag(true);
          else onTapRef.current?.();
        },
        onPanResponderTerminate: () => {
          if (ended.current) return;
          if (moved.current) editorRef.current.endDrag(false);
        },
      }),
    [id],
  );

  return (
    <View
      ref={viewRef}
      {...pan.panHandlers}
      accessibilityLabel="Drag to move block"
      style={[
        { width: size, height: size, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
        Platform.OS === 'web' ? ({ cursor: 'grab', userSelect: 'none', touchAction: 'none' } as any) : null,
      ]}
    >
      {drawn && <GripIcon size={size >= 30 ? 20 : 16} color={t.faint} />}
    </View>
  );
}
