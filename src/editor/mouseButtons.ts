import { Platform } from 'react-native';

/**
 * Web: whether the mouse is moving with no button held. PanResponder events don't carry
 * `buttons`, so this watches the real pointer events. Drag/resize handles use it to ignore
 * moves that aren't part of a press (e.g. when a mouseup never reached the responder system).
 */
let lastMouseButtons: number | null = null;

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  const track = (e: PointerEvent) => {
    lastMouseButtons = e.pointerType === 'mouse' ? e.buttons : null;
  };
  for (const t of ['pointerdown', 'pointermove', 'pointerup'] as const) window.addEventListener(t, track, true);
}

export const mouseReleased = () => lastMouseButtons === 0;
