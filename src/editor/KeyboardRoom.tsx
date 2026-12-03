import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, type KeyboardEvent, LayoutAnimation, type LayoutChangeEvent, Platform, View } from 'react-native';

type Props = { /** Window y of the parent's top edge (the status bar inset). */ offset: number; children: React.ReactNode };

/** A real "keyboard hides" lasts; one between two fields is followed by "will show" within ~50 ms. */
const HANDOVER_MS = 100;

/**
 * iOS: makes room for the keyboard like KeyboardAvoidingView (padding), but waits a moment before
 * giving the room back. When the keyboard changes hands between two fields (block → block, table cell
 * → cell, block → link field) iOS reports "will hide" and right after "will show"; the stock view
 * grew and shrank in between, which moved the page (the scroll offset is clamped at the page end),
 * dropped the toolbar behind the keyboard for a moment and lost a key tapped meanwhile.
 */
function IosKeyboardRoom({ offset, children }: Props) {
  const [bottom, setBottom] = useState(0);
  const shown = useRef(0);
  const frame = useRef<{ y: number; height: number } | null>(null);
  /** Window y of the keyboard's top edge; null: no keyboard. */
  const keyboardTop = useRef<number | null>(null);
  const offsetRef = useRef(offset);
  /** Re-compute the room (set up below; `e`: the keyboard event to animate along with). */
  const update = useRef<(e?: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    offsetRef.current = offset;
  });

  useEffect(() => {
    update.current = (e) => {
      const f = frame.current;
      const top = keyboardTop.current;
      const next = f && top !== null ? Math.max(0, f.y + f.height - (top - offsetRef.current)) : 0;
      if (next === shown.current) return;
      shown.current = next;
      if (e?.duration) {
        const duration = Math.max(10, e.duration);
        LayoutAnimation.configureNext({ duration, update: { duration, type: LayoutAnimation.Types[e.easing] ?? 'keyboard' } });
      }
      setBottom(next);
    };
    keyboardTop.current = Keyboard.metrics()?.screenY ?? null;
    update.current();
    let hiding: ReturnType<typeof setTimeout> | null = null;
    const keep = () => {
      if (hiding) clearTimeout(hiding);
      hiding = null;
    };
    const subs = [
      Keyboard.addListener('keyboardWillShow', (e) => {
        keep();
        keyboardTop.current = e.endCoordinates.screenY;
        update.current(e);
      }),
      Keyboard.addListener('keyboardWillHide', (e) => {
        keep();
        hiding = setTimeout(() => {
          hiding = null;
          keyboardTop.current = null;
          update.current(e);
        }, HANDOVER_MS);
      }),
    ];
    return () => {
      keep();
      subs.forEach((s) => s.remove());
    };
  }, []);

  const onLayout = (e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    frame.current = { y, height };
    update.current();
  };

  return (
    <View style={{ flex: 1, paddingBottom: bottom }} onLayout={onLayout}>
      {children}
    </View>
  );
}

/** Android (web: a plain view): as before. */
function PlainKeyboardRoom({ children }: Props) {
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
      {children}
    </KeyboardAvoidingView>
  );
}

/** The editor's frame: everything in it stays above the on-screen keyboard. */
export const KeyboardRoom = Platform.OS === 'ios' ? IosKeyboardRoom : PlainKeyboardRoom;
