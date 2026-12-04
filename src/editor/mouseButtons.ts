import { Platform } from 'react-native';

/**
 * Web: whether the mouse is moving with no button held. PanResponder events don't carry
 * `buttons`, so this watches the real pointer events. Drag/resize handles use it to ignore
 * moves that aren't part of a press (e.g. when a mouseup never reached the responder system).
 */
let lastMouseButtons: number | null = null;
/** Web: the element the current (or last) press started on – mouse, touch or pen. */
let pressTarget: Node | null = null;
/** Web: the pointer type of the current (or last) press. */
let pressPointer = '';

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  const track = (e: PointerEvent) => {
    lastMouseButtons = e.pointerType === 'mouse' ? e.buttons : null;
    if (e.type === 'pointerdown') {
      pressTarget = e.target as Node | null;
      pressPointer = e.pointerType;
    }
  };
  for (const t of ['pointerdown', 'pointermove', 'pointerup'] as const) window.addEventListener(t, track, true);
}

export const mouseReleased = () => lastMouseButtons === 0;

/**
 * Whether the current press started inside `node` (a handle's own view). On web the responder
 * system asks "should move set responder" of whatever is under the mouse, so a drag that began
 * elsewhere (marquee, text selection) would otherwise grab a drag or resize handle it passes over.
 * Native: move events always target the view the touch started on, so this always holds.
 */
export const pressStartedIn = (node: unknown): boolean => {
  if (Platform.OS !== 'web') return true;
  const el = node as Node | null;
  return !!el && !!pressTarget && typeof el.contains === 'function' && el.contains(pressTarget);
};

/** A move may (re)claim a handle only while a press that started on it is still held. */
export const moveMayClaim = (node: unknown) => !mouseReleased() && pressStartedIn(node);

/** Whether the current press is a mouse's (web); touch, pen and native presses are not. */
export const pressIsMouse = () => Platform.OS === 'web' && pressPointer === 'mouse';
