/**
 * Code blocks: syntax-highlighted text and the language dropdown (src/lib/codeLangs.ts, src/lib/codeHighlight.ts).
 *
 * - CodeText draws the code in the theme's syntax colours (plain when there is no language or it is too long).
 *   While editing it is also the mirror under the field, whose own text is then transparent (see `codeOverlay`).
 * - The language label sits in the top band of the block (it never covers code). Desktop: shown on hover and
 *   while editing; phone: while editing, and faintly on blocks that have a language. A press opens the dropdown
 *   under the block, at its right edge; the code keeps the keyboard focus, so ↑/↓, Enter / Tab and Esc are handled by the block's own key
 *   handler (`useLanguageMenu().onKey`), like the `/` menu and the page picker.
 * - Keyboard: block menu (⌘/Ctrl+.) → Language… opens the same dropdown (`openLanguageMenu`).
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, Text, TextStyle, View } from 'react-native';
import { updateBlock } from '@/data/model';
import { tokenizeCode } from '@/lib/codeHighlight';
import { CODE_LANGS, codeLang, langLabel, PLAIN_LABEL } from '@/lib/codeLangs';
import { webData } from '@/lib/desktop';
import { CheckIcon, ChevronIcon, useIconScale } from '@/ui/icons';
import { Theme, useTheme } from '@/ui/theme';
import { afterModalsClose } from './focus';
import { recheckVisible, useKeepVisible } from './keepVisible';
import { breakUndoStep } from './undo';

const web = Platform.OS === 'web' && typeof document !== 'undefined';

/** Height of the band at the top of a code block that holds the language label. */
export const LABEL_BAND = 26;

/** Dropdown entries: Plain text, then the languages ('' = plain). */
const ENTRIES: { id: string; label: string }[] = [{ id: '', label: PLAIN_LABEL }, ...CODE_LANGS];

/** The code in its syntax colours (one Text with coloured runs; plain text when not highlighted). */
export function CodeText({ text, lang, style, suffix = '' }: { text: string; lang: string; style: TextStyle | TextStyle[]; suffix?: string }) {
  const t = useTheme();
  const tokens = useMemo(() => tokenizeCode(text, lang), [text, lang]);
  return (
    <Text style={style}>
      {tokens ? tokens.map((tk, i) => (tk.kind ? <Text key={i} style={{ color: t.syntax[tk.kind] }}>{tk.text}</Text> : tk.text)) : text}
      {suffix}
    </Text>
  );
}

/**
 * Highlight the focused code block while typing: the coloured mirror shows through the field, whose text is
 * transparent while its caret and selection stay visible. Web only – on iOS the field's text layout isn't
 * guaranteed to match the mirror's to the pixel, so the caret could drift from the letters; editing stays plain there.
 */
export const codeOverlay = web;

let selectionCss = false;
/** Web: the field's selection must stay see-through, or it hides the coloured letters under it. */
function installSelectionCss() {
  if (!web || selectionCss) return;
  selectionCss = true;
  const style = document.createElement('style');
  style.textContent = `
textarea[data-codeinput]::selection { color: transparent; background: rgba(32, 115, 210, 0.25); }
textarea[data-codeinput="dark"]::selection { background: rgba(82, 156, 202, 0.35); }
`;
  document.head.appendChild(style);
}

/** Props for the focused code field when the overlay is on: transparent text, visible caret and selection. */
export function overlayInputProps(t: Theme, dark: boolean): { style: any; extra: object } {
  installSelectionCss();
  return {
    style: { color: 'transparent', caretColor: t.text },
    extra: webData({ codeinput: dark ? 'dark' : 'light' }),
  };
}

// ---------- opening from elsewhere (block menu → Language…) ----------

const openers = new Map<string, () => void>();

/** Block menu → Language…: the block's dropdown opens, with the code focused. */
export function openLanguageMenu(blockId: string) {
  openers.get(blockId)?.();
}

// ---------- state ----------

export type LanguageMenu = {
  open: boolean;
  /** The block's id (its label is found by it). */
  id: string;
  active: number;
  setActive: (i: number) => void;
  toggle: () => void;
  close: () => void;
  pick: (i: number) => void;
  /** A key in the code field while the dropdown is open: true when the dropdown took it. */
  onKey: (key: string, shift: boolean) => boolean;
  /** The caret moved in the field (a tap in the code, native): the dropdown closes. */
  onSelection: () => void;
};

/**
 * The dropdown of block `id`. `focus()` makes the block the one being edited (a press on the label of a block
 * that isn't, or Language… from the block menu): choosing then never takes the keyboard away from the code.
 */
export function useLanguageMenu(id: string, lang: string, focused: boolean, focus: () => void): LanguageMenu {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const openedAt = useRef(0);
  const current = Math.max(0, ENTRIES.findIndex((e) => e.id === codeLang(lang)));

  const show = () => {
    setActive(current);
    openedAt.current = Date.now();
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (i: number) => {
    const next = ENTRIES[i]?.id ?? '';
    setOpen(false);
    if (next === codeLang(lang) && !(lang && !codeLang(lang))) return;
    // Its own undo step, apart from the typing around it.
    breakUndoStep();
    updateBlock(id, { lang: next });
    breakUndoStep();
  };
  const latest = useRef({ show, focus, focused });
  useLayoutEffect(() => {
    latest.current = { show, focus, focused };
  });

  useEffect(() => {
    const opener = () => {
      const l = latest.current;
      if (!l.focused) l.focus();
      // After the block menu (a modal that traps focus) is gone.
      afterModalsClose(() => latest.current.show());
    };
    openers.set(id, opener);
    return () => {
      if (openers.get(id) === opener) openers.delete(id);
    };
  }, [id]);

  // Editing ended (blur, another block): the dropdown goes with it – unless it was just opened on a block that
  // isn't being edited yet (it gets the focus right away).
  useEffect(() => {
    if (open && !focused && Date.now() - openedAt.current > 600) setOpen(false);
  }, [open, focused]);

  return {
    open,
    id,
    active,
    setActive,
    toggle: () => {
      if (open) return close();
      if (!focused) focus();
      show();
    },
    close,
    pick,
    onKey: (key, shift) => {
      if (!open) return false;
      const n = ENTRIES.length;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        setActive((i) => (i + (key === 'ArrowDown' ? 1 : n - 1)) % n);
        return true;
      }
      if (key === 'Home' || key === 'End') {
        setActive(key === 'Home' ? 0 : n - 1);
        return true;
      }
      if (key === 'Enter' || (key === 'Tab' && !shift)) {
        pick(active);
        return true;
      }
      if (key === 'Escape') {
        close();
        return true;
      }
      return false;
    },
    onSelection: () => {
      if (open && !web && Date.now() - openedAt.current > 600) setOpen(false);
    },
  };
}

// ---------- view ----------

/**
 * The label in the block's top-right corner. `shown`: hovered or edited (desktop), edited (phone); otherwise a
 * language is still named faintly on the phone.
 */
export function LanguageLabel({ lang, menu, shown, wide }: { lang: string; menu: LanguageMenu; shown: boolean; wide: boolean }) {
  const t = useTheme();
  const k = useIconScale(1.5);
  const faint = !shown && !wide && !!codeLang(lang) && !menu.open;
  const visible = shown || faint || menu.open;
  const name = langLabel(lang);
  return (
    <Pressable
      onPress={menu.toggle}
      {...webData({ langlabel: menu.id })}
      // The code keeps the keyboard focus (web: no focus move on mousedown; native: the page keeps taps).
      {...({ onMouseDown: (e: any) => e.preventDefault() } as any)}
      // Tab stays indent / outdent while editing; ⌘/Ctrl+. → Language… is the keyboard way.
      tabIndex={-1}
      accessibilityRole="button"
      accessibilityLabel={`Language: ${name}`}
      accessibilityState={{ expanded: menu.open }}
      aria-expanded={menu.open}
      aria-haspopup="menu"
      // Phone: a 44 pt target (the band is the top part of it).
      hitSlop={wide ? 4 : { top: 0, bottom: 44 - LABEL_BAND, left: 10, right: 0 }}
      pointerEvents={visible ? 'auto' : 'none'}
      style={({ hovered }: any) => ({
        position: 'absolute',
        top: 0,
        right: 0,
        height: LABEL_BAND,
        paddingLeft: 10,
        paddingRight: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        borderRadius: 6,
        opacity: visible ? 1 : 0,
        backgroundColor: menu.open || hovered ? t.hover : 'transparent',
      })}
    >
      <Text numberOfLines={1} style={{ color: faint ? t.faint : t.muted, fontSize: 12 }}>
        {name}
      </Text>
      {!faint && <ChevronIcon dir="down" size={Math.round(12 * k)} color={t.muted} />}
    </Pressable>
  );
}

/**
 * The dropdown, in the page right under the code block at its right edge (under the label) – like the other
 * pickers it pushes the blocks below down instead of covering them.
 */
export function LanguageDropdown({ lang, menu, wide }: { lang: string; menu: LanguageMenu; wide: boolean }) {
  const t = useTheme();
  const k = useIconScale(1.5);
  const id = menu.id;
  const rootRef = useRef<any>(null);
  useKeepVisible(rootRef, true);
  const closeRef = useRef(menu.close);
  useLayoutEffect(() => {
    closeRef.current = menu.close;
  });

  // Web: a press outside the label and the dropdown closes it (the code keeps the focus it has).
  useEffect(() => {
    if (!web) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const onLabel = target?.closest?.('[data-langlabel]')?.getAttribute('data-langlabel') === id;
      if (!onLabel && !(rootRef.current as HTMLElement | null)?.contains?.(target)) closeRef.current();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [id]);

  return (
    <View
      ref={rootRef}
      onLayout={recheckVisible}
      accessibilityRole="menu"
      accessibilityLabel="Language"
      {...({ onMouseDown: (e: any) => e.preventDefault() } as any)}
      style={{
        alignSelf: 'flex-end',
        marginTop: 4,
        marginBottom: 4,
        minWidth: 180,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: 8,
        paddingVertical: 4,
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 10,
        elevation: 3,
      }}
    >
      <Text style={{ color: t.muted, fontSize: 11, fontWeight: '600', paddingHorizontal: 10, paddingTop: 2, paddingBottom: 4 }}>LANGUAGE</Text>
      {ENTRIES.map((e, i) => {
        const chosen = e.id === codeLang(lang);
        return (
          <Pressable
            key={e.id || 'plain'}
            onPress={() => menu.pick(i)}
            {...({ onPointerEnter: () => menu.setActive(i) } as any)}
            tabIndex={-1}
            accessibilityRole="menuitem"
            accessibilityState={{ selected: chosen }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              minHeight: wide ? 30 : 44,
              backgroundColor: i === menu.active ? t.hover : 'transparent',
            }}
          >
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>{e.label}</Text>
            <View style={{ width: Math.round(16 * k) }}>{chosen && <CheckIcon size={Math.round(16 * k)} color={t.accent} />}</View>
          </Pressable>
        );
      })}
    </View>
  );
}
