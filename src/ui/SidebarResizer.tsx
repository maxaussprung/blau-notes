import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useValue } from 'tinybase/ui-react';
import { DEVICE, deviceStore } from '@/data/local';
import { clampSidebarWidth, keyedSidebarWidth, maxSidebarWidth, SIDEBAR_MIN } from '@/lib/sidebarWidth';
import { useTheme } from './theme';

const KEY = 'sidebarWidth';

/**
 * The sidebar's width in the wide layout (src/lib/sidebarWidth.ts): the width being dragged, else the one stored
 * on this device, else the default – clamped to the window.
 */
export function useSidebarWidth(windowWidth: number) {
  const stored = useValue(KEY, DEVICE);
  const [dragging, setDragging] = useState<number | null>(null);
  return { width: clampSidebarWidth(dragging ?? stored, windowWidth), setDragging };
}

/**
 * The sidebar's right edge (web, wide layout): drag to resize, double-click for the default width, arrow keys
 * (Shift: bigger steps), Home and End when focused. The chosen width is saved on this device when the drag ends.
 */
export function SidebarResizer({
  width,
  windowWidth,
  setDragging,
}: {
  width: number;
  windowWidth: number;
  setDragging: (w: number | null) => void;
}) {
  const t = useTheme();
  const ref = useRef<any>(null);
  const [hover, setHover] = useState(false);
  const [active, setActive] = useState(false);
  const [focused, setFocused] = useState(false);
  const live = useRef({ width, windowWidth });
  useEffect(() => {
    live.current = { width, windowWidth };
  });

  useEffect(() => {
    const el = ref.current as HTMLElement | null;
    if (Platform.OS !== 'web' || !el) return;
    let start: { x: number; width: number; id: number } | null = null;
    let last = 0;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text selection while dragging
      start = { x: e.clientX, width: live.current.width, id: e.pointerId };
      last = start.width;
      el.setPointerCapture?.(e.pointerId);
      document.body.style.userSelect = 'none';
      setActive(true);
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      last = clampSidebarWidth(start.width + e.clientX - start.x, live.current.windowWidth);
      setDragging(last);
    };
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const moved = last !== start.width;
      start = null;
      document.body.style.userSelect = '';
      setActive(false);
      if (moved) deviceStore.setValue(KEY, last);
      setDragging(null);
    };
    const onDouble = () => deviceStore.delValue(KEY);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('dblclick', onDouble);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('dblclick', onDouble);
      document.body.style.userSelect = '';
    };
  }, [setDragging]);

  if (Platform.OS !== 'web') return null;
  const lit = hover || active || focused;
  return (
    <View
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={maxSidebarWidth(windowWidth)}
      tabIndex={0}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(e: any) => {
        const next = keyedSidebarWidth(width, e.nativeEvent?.key ?? e.key, !!(e.nativeEvent?.shiftKey ?? e.shiftKey), windowWidth);
        if (next === undefined) return;
        e.preventDefault();
        deviceStore.setValue(KEY, next);
      }}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        right: -4,
        width: 8,
        zIndex: 10,
        alignItems: 'center',
        cursor: 'col-resize',
        outlineStyle: 'none',
      } as any}
    >
      <View style={{ width: 2, height: '100%', backgroundColor: lit ? t.accent : 'transparent', opacity: active || focused ? 0.9 : 0.5 }} />
    </View>
  );
}
