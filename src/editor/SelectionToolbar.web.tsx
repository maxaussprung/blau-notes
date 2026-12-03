/**
 * Web / desktop app: a small floating toolbar just above a text selection in the block (or table cell)
 * being edited – Bold, Italic, Strikethrough, Inline code, Highlight, Link… (below the selection when
 * there's no room above). It shows once a selection is made (mouse released, or Shift+arrows / ⌘A),
 * never while dragging or typing, and hides when the selection collapses, on blur and on Esc. Its
 * buttons don't take focus, so the selection stays in the field and is kept on the formatted words.
 * Keys for the same actions: FORMAT_BUTTONS (formatting.ts).
 */
import React, { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { activeFormats, type FormatKind } from '@/lib/inlineFormat';
import { comboText } from '@/lib/shortcuts';
import { mono, type Theme, useTheme } from '@/ui/theme';
import { FORMAT_BUTTONS, type FormatAction, formatTarget } from './formatting';
import { WebPortal } from './WebPortal';

const GAP = 8;
const MARGIN = 8;
/** Mirror-div styles: everything that decides where the text wraps. */
const MIRROR = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
  'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant',
  'fontStretch', 'fontFeatureSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'textAlign',
  'tabSize', 'direction', 'whiteSpace', 'overflowWrap', 'wordBreak',
] as const;

/**
 * Where text[start..end] of a textarea is drawn (viewport coordinates, one rect per line): a hidden copy of
 * the field with the same box and font lays the text out the same way; a span around the selection is measured.
 */
export function selectionRects(el: HTMLTextAreaElement, start: number, end: number): DOMRect[] {
  const cs = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  const m = document.createElement('div');
  for (const p of MIRROR) (m.style as any)[p] = (cs as any)[p];
  Object.assign(m.style, {
    position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: 'auto',
    visibility: 'hidden', pointerEvents: 'none', overflow: 'hidden', margin: '0',
  });
  if (cs.whiteSpace === 'normal' || !cs.whiteSpace) m.style.whiteSpace = 'pre-wrap';
  const span = document.createElement('span');
  span.textContent = el.value.slice(start, end);
  m.append(document.createTextNode(el.value.slice(0, start)), span, document.createTextNode(el.value.slice(end) + ' '));
  document.body.append(m);
  const rects = [...span.getClientRects()]
    .filter((r) => r.width > 0)
    .map((r) => new DOMRect(r.left - el.scrollLeft, r.top - el.scrollTop, r.width, r.height));
  m.remove();
  return rects;
}

/** The visible part of the page the field scrolls in (its nearest scrolling ancestor), else the window. */
function visibleArea(el: Element): { top: number; bottom: number } {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) {
      const r = p.getBoundingClientRect();
      return { top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

type View = { top: number; left: number; active: FormatKind[] };

const isNavKey = (k: string) => k === 'Shift' || k.startsWith('Arrow') || k === 'Home' || k === 'End' || k === 'PageUp' || k === 'PageDown';
const isModifier = (k: string) => k === 'Shift' || k === 'Meta' || k === 'Control' || k === 'Alt' || k === 'CapsLock' || k === 'Fn' || k === 'OS';

export function SelectionToolbar() {
  const t = useTheme();
  const [view, setView] = useState<View | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const size = useRef({ w: 214, h: 38 });
  const shown = useRef(false);
  const dragging = useRef(false);

  const hide = () => {
    shown.current = false;
    setView(null);
  };

  /** Show (or with `show` false: only update / hide) the toolbar for the current selection. */
  const update = (show: boolean) => {
    const target = formatTarget();
    const el = target?.element();
    if (!target || !el || document.activeElement !== el) return hide();
    const { text, start, end } = target.selection();
    if (start === end || !text.slice(start, end).trim()) return hide();
    if (!show && !shown.current) return;
    const rects = selectionRects(el, start, end);
    const area = visibleArea(el);
    const first = rects[0];
    const last = rects[rects.length - 1];
    if (!first || last.bottom < area.top || first.top > area.bottom) return hide();
    const { w, h } = size.current;
    let top = first.top - h - GAP;
    let anchor = first;
    if (top < area.top + MARGIN) {
      top = last.bottom + GAP; // no room above: below the selection
      anchor = last;
    }
    const left = Math.max(MARGIN, Math.min(window.innerWidth - w - MARGIN, anchor.left + anchor.width / 2 - w / 2));
    shown.current = true;
    setView({ top: Math.round(top), left: Math.round(left), active: activeFormats(text, start, end) });
  };
  const updateRef = useRef(update);
  useLayoutEffect(() => {
    updateRef.current = update;
  });

  // The real size once drawn (the first position used an estimate).
  useLayoutEffect(() => {
    const el = bar.current;
    if (!view || !el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    if (Math.abs(w - size.current.w) > 1 || Math.abs(h - size.current.h) > 1) {
      size.current = { w, h };
      updateRef.current(false);
    }
  }, [view]);

  useEffect(() => {
    const later = (show: boolean) => setTimeout(() => updateRef.current(show), 0);
    const onDown = (e: MouseEvent) => {
      if (bar.current?.contains(e.target as Node)) return;
      // A drag selects across text: nothing shows (or reacts) until the button is released.
      dragging.current = e.button === 0;
      hide();
    };
    const onUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      later(true);
    };
    const onSelection = () => {
      if (!dragging.current) updateRef.current(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && shown.current && !e.isComposing) {
        // First Esc only closes the toolbar (the next one stops editing, as usual).
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      if (isModifier(e.key) || isNavKey(e.key) || e.metaKey || e.ctrlKey) return;
      hide(); // typing
    };
    const onKeyUp = (e: KeyboardEvent) => {
      // A selection made or changed from the keyboard (Shift+arrows, ⌘/Ctrl+A) or a format key.
      if ((e.shiftKey && isNavKey(e.key)) || e.metaKey || e.ctrlKey || e.key === 'Meta' || e.key === 'Control') later(true);
    };
    const onFocusOut = () => later(false);
    const onScroll = () => {
      if (shown.current) updateRef.current(false);
    };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('mouseup', onUp, true);
    document.addEventListener('selectionchange', onSelection);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('mouseup', onUp, true);
      document.removeEventListener('selectionchange', onSelection);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const run = (action: FormatAction) => {
    const target = formatTarget();
    if (!target) return;
    if (action === 'link') hide();
    target.run(action);
    if (action !== 'link') requestAnimationFrame(() => updateRef.current(true));
  };

  if (!view) return null;
  return (
    <WebPortal>
      <div
        ref={bar}
        role="toolbar"
        aria-label="Format text"
        aria-orientation="horizontal"
        // Keep focus and the selection in the text field.
        onMouseDown={(e) => e.preventDefault()}
        style={{
          position: 'fixed',
          top: view.top,
          left: view.left,
          zIndex: 1000,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          padding: 3,
          background: t.popover,
          border: `1px solid ${t.popoverBorder}`,
          borderRadius: 8,
          boxShadow: '0 4px 16px rgba(0,0,0,0.18)',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          userSelect: 'none',
        }}
      >
        {FORMAT_BUTTONS.map((b) => (
          <React.Fragment key={b.action}>
            {b.action === 'link' && <div aria-hidden style={{ width: 1, alignSelf: 'stretch', margin: '4px 2px', background: t.popoverBorder }} />}
            <ToolButton
              t={t}
              action={b.action}
              name={b.name}
              keys={b.keys}
              on={b.action !== 'link' && view.active.includes(b.action)}
              onPress={() => run(b.action)}
            />
          </React.Fragment>
        ))}
      </div>
    </WebPortal>
  );
}

/** The button face of an action (also used for its look in the phone toolbar). */
function Glyph({ action, t, color }: { action: FormatAction; t: Theme; color: string }) {
  const base: CSSProperties = { color, fontSize: 15, lineHeight: '20px' };
  switch (action) {
    case 'bold':
      return <span style={{ ...base, fontWeight: 700 }}>B</span>;
    case 'italic':
      return <span style={{ ...base, fontStyle: 'italic', fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 16 }}>I</span>;
    case 'strike':
      return <span style={{ ...base, textDecoration: 'line-through' }}>S</span>;
    case 'code':
      return <span style={{ ...base, fontFamily: mono, fontSize: 12 }}>{'</>'}</span>;
    case 'highlight':
      return <span style={{ ...base, background: t.highlight, color: t.text, borderRadius: 3, padding: '0 4px' }}>A</span>;
    case 'link':
      return <span style={{ ...base, fontSize: 13 }}>🔗</span>;
  }
}

function ToolButton({ t, action, name, keys, on, onPress }: {
  t: Theme; action: FormatAction; name: string; keys: string[]; on: boolean; onPress: () => void;
}) {
  const [hover, setHover] = useState(false);
  const toggle = action !== 'link';
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={name}
      aria-pressed={toggle ? on : undefined}
      aria-keyshortcuts={keys.map((k) => (k === 'Mod' ? (/Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Meta' : 'Control') : k)).join('+')}
      title={`${toggle && on ? `Remove ${name.toLowerCase()}` : name} (${comboText(keys)})`}
      onClick={onPress}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        all: 'unset',
        boxSizing: 'border-box',
        cursor: 'pointer',
        minWidth: 30,
        height: 30,
        padding: '0 6px',
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: on ? t.accentSoft : hover ? t.popoverHover : 'transparent',
      }}
    >
      <Glyph action={action} t={t} color={on ? t.accent : t.text} />
    </button>
  );
}
