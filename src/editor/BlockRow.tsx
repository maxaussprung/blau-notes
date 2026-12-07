import { router } from 'expo-router';
import { CheckBox } from '@/ui/CheckBox';
import React, { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, Text, TextInput, TextStyle, useColorScheme, View, ViewStyle } from 'react-native';
import { useCell, useRow } from 'tinybase/ui-react';
import {
  addBlock, addSubpage, Block, BlockType, ClipBlock, convertToSubpage, convertToTable, getBlock, insertPasted, isTextType, pasteClipBlocks, PasteBlock, removeBlock,
  updateBlock,
} from '@/data/model';
import { readBlocks } from './clipboard';
import { choosePaste, htmlToBlocks } from '@/lib/pasteHtml';
import { looksLikeMarkdown, parseMarkdown } from '@/lib/pasteMarkdown';
import { selectableText, webData } from '@/lib/desktop';
import { pickImage } from '@/lib/images';
import { asUrl, inlineText, linkMarkdown, pageIdOf, pageTrigger, parseInline, safeHref, wrapLink } from '@/lib/links';
import { openUrl } from '@/lib/openUrl';
import { InlineMarkdown } from '@/lib/markdown';
import { formatForKey, toggleFormat } from '@/lib/inlineFormat';
import { isApple } from '@/lib/shortcuts';
import { DueButton, DueDateModal, DueLabel } from '@/ui/DueDate';
import { usePageSpaceColor } from '@/ui/spaceColors';
import { BlockTypeIcon, PageIcon, PlusIcon, useIconScale } from '@/ui/icons';
import { mono, Theme, useTheme } from '@/ui/theme';
import {
  applyShortcut, backspaceAtStart, codeIndent, filterOptions, focusReq, indent, lastSelection, linkAt, nextTextBlock, prevTextBlock, splitLines,
} from './editor';
import { enterAction, forwardChange, splitOnInput, textChange } from './keys';
import { spaceKey } from '@/ui/primitives';
import { tabbables } from './focus';
import { LinkOption, linkOptions, optionHref, PagePicker } from './LinkPicker';
import { useEditor } from './EditorContext';
import { useKeepVisible } from './keepVisible';
import { type Anchor, FloatingMenu } from './Floating';
import { clearFormatTarget, type FormatAction, formatSelectionChanged, type FormatTarget, setFormatTarget } from './formatting';
import { breakUndoStep } from './undo';
import { tokenizeCode } from '@/lib/codeHighlight';
import { typedFenceLang } from '@/lib/codeLangs';
import { CodeText, codeOverlay, LABEL_BAND, LanguageDropdown, LanguageLabel, overlayInputProps, useLanguageMenu } from './CodeBlock';
import { DragHandle } from './DragHandle';
import { ImageBlock } from './ImageBlock';
import { TableBlock } from './TableBlock';

export const INDENT = 26;
/** dataSet of the hover gutter left of a block: a press on its empty part may start a marquee. */
const GUTTER = { gutter: '' };

function textStyle(type: BlockType, t: Theme): TextStyle {
  const base: TextStyle = { color: t.text, fontSize: 16, lineHeight: 24 };
  switch (type) {
    case 'h1':
      return { ...base, fontSize: 28, lineHeight: 36, fontWeight: '700' };
    case 'h2':
      return { ...base, fontSize: 22, lineHeight: 30, fontWeight: '600' };
    case 'h3':
      return { ...base, fontSize: 18, lineHeight: 26, fontWeight: '600' };
    case 'code':
      return { ...base, fontFamily: mono, fontSize: 14, lineHeight: 21 };
    default:
      return base;
  }
}

const PLACEHOLDER: Partial<Record<BlockType, string>> = {
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  bullet: 'List',
  numbered: 'List',
  todo: 'Checkbox',
  task: 'To-do',
  quote: 'Quote',
  code: 'Code',
};

function hasFocus(el: any): boolean {
  if (!el) return false;
  if (typeof el.isFocused === 'function') return el.isFocused();
  return typeof document !== 'undefined' && document.activeElement === el;
}

function setCaret(input: any, pos: number) {
  if (!input) return;
  if (typeof input.setSelectionRange === 'function') input.setSelectionRange(pos, pos);
  else input.setSelection?.(pos, pos);
}

function Checkbox({ checked, round, color, label, onToggle, t }: { checked: boolean; round?: boolean; color?: string; label: string; onToggle: () => void; t: Theme }) {
  const c = color ?? t.accent;
  return (
    <Pressable
      onPress={onToggle}
      {...spaceKey(onToggle)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={label}
      hitSlop={8}
      style={{ paddingTop: 3, paddingRight: 8, borderRadius: 4 }}
    >
      <CheckBox checked={checked} round={round} color={c} ring={round ? c : t.muted} mark={color ? t.onSpace : t.onAccent} />
    </Pressable>
  );
}

const BULLETS = ['•', '◦', '▪'];

function SubpageLink({ pageId, t, onLongPress }: { pageId: string; t: Theme; onLongPress: () => void }) {
  const title = (useCell('pages', pageId, 'title') as string | undefined) || 'Untitled';
  const k = useIconScale(); // the title follows the system text size, so does its mark
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push(`/page/${pageId}` as any)}
      onLongPress={onLongPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 }}
    >
      <PageIcon size={Math.round(18 * k)} color={t.muted} />
      <Text style={{ color: t.text, fontSize: 16, fontWeight: '500', textDecorationLine: 'underline', textDecorationColor: t.border } as any}>
        {title}
      </Text>
    </Pressable>
  );
}

function SlashMenu({ query, active, onPick, anchor, t }: { query: string; active: number; onPick: (type: BlockType) => void; anchor: Anchor; t: Theme }) {
  const options = filterOptions(query);
  const k = useIconScale(1.5);
  return (
    <FloatingMenu anchor={anchor} width={320}>
      {options.map((o, i) => (
        <Pressable
          key={o.type}
          onPress={() => onPick(o.type)}
          accessibilityRole="button"
          {...webData(i === active ? { menuactive: '' } : undefined)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 10,
            paddingVertical: 6,
            backgroundColor: i === active ? t.hover : 'transparent',
          }}
        >
          <View style={{ width: Math.round(30 * k), height: Math.round(30 * k), borderRadius: 5, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}>
            <BlockTypeIcon type={o.type} size={Math.round(16 * k)} color={t.text} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontSize: 14 }}>{o.label}</Text>
            <Text style={{ color: t.muted, fontSize: 12 }}>{o.hint}</Text>
          </View>
        </Pressable>
      ))}
    </FloatingMenu>
  );
}

export const BlockRow = memo(function BlockRow({
  id,
  number,
  containerWidth,
}: {
  id: string;
  number: number;
  containerWidth: number;
}) {
  const t = useTheme();
  const editor = useEditor();
  const row = useRow('blocks', id) as unknown as Block;
  const type = (row.type ?? 'text') as BlockType;
  const storeText = (row.text as string) ?? '';
  const indentLevel = Number(row.indent ?? 0);
  const focused = editor.focus?.id === id;
  // Phone: when focus moves to another block, this field keeps the keyboard until the new field has
  // taken it over (this field's blur). Keys typed in between still arrive here and are forwarded to the
  // new block (forwardIfStale) instead of getting lost with an unmounted field.
  const [handover, setHandover] = useState(false);
  const [wasFocused, setWasFocused] = useState(focused);
  if (wasFocused !== focused) {
    setWasFocused(focused);
    setHandover(!focused && Platform.OS !== 'web' && !!editor.focus);
  } else if (handover && !editor.focus) setHandover(false); // editing ended (Done): nothing to hand over
  const editing = focused || handover;
  const spaceColor = usePageSpaceColor(row.pageId as string | undefined);
  const [dueOpen, setDueOpen] = useState(false);
  /** The due-date dialog was opened with the date button while editing: the caret returns to the text. */
  const dueFromEdit = useRef(false);

  // The focused input edits a local draft so keystrokes never wait for a store round-trip
  // (on iOS a stale controlled value would otherwise fight the native text).
  // Changes made elsewhere (merge, split, shortcuts) arrive via the store and replace the draft.
  const [, rerender] = useState(0);
  const draftRef = useRef(storeText);
  const lastWritten = useRef(storeText);
  if (storeText !== lastWritten.current) {
    // Synchronously adopt external changes so a freshly focused input never mounts with stale text.
    lastWritten.current = storeText;
    draftRef.current = storeText;
  }
  const text = editing ? draftRef.current : storeText;
  /** Native: the text the field last reported (or was given by us). */
  const nativeRef = useRef(storeText);
  /** Keys forwarded to the newly focused block: for which focus request (`n`), and the caret there. */
  const forwarded = useRef<{ n: number; at: number } | null>(null);
  const writeText = (value: string) => {
    lastWritten.current = value;
    draftRef.current = value;
    nativeRef.current = value;
    rerender((n) => n + 1);
    updateBlock(id, { text: value });
    formatSelectionChanged();
  };
  const inputRef = useRef<any>(null);
  const sel = useRef({ start: 0, end: 0 });
  const softBreak = useRef(false);
  const [hover, setHover] = useState(false);
  // Web: hover tracked with DOM pointerenter/leave on the row. Pressable's own hover ends as
  // soon as the pointer enters a nested Pressable (block text, ＋), which hid the gutter.
  const rowNode = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = rowNode.current;
    if (Platform.OS !== 'web' || !el?.addEventListener) return;
    const enter = (e: PointerEvent) => e.pointerType !== 'touch' && setHover(true);
    const leave = (e: PointerEvent) => e.pointerType !== 'touch' && setHover(false);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
    };
  }, []);
  const [slashIndex, setSlashIndex] = useState(0);
  const lang = String(row.lang ?? '');
  const langMenu = useLanguageMenu(id, lang, focused, () => editor.setFocus(focusReq(id, lastSelection[id]?.end ?? 'end')));
  /** The block just became code by typing ```: a language name and a space or Enter sets its language (```ts ). */
  const fenceFresh = useRef(false);
  const dark = useColorScheme() === 'dark';

  // No matching block type: the menu closes, so Enter etc. act as usual (`/etc` is just text).
  const slashOpen =
    focused && type === 'text' && text.startsWith('/') && !text.includes(' ', 1) && text.length < 24 && filterOptions(text.slice(1)).length > 0;
  const slashQuery = slashOpen ? text.slice(1) : '';

  // Page picker: `[[query` or `@query` right before the caret. Esc dismisses that trigger.
  const [caretPos, setCaretPos] = useState(0);
  const [pickIndex, setPickIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState(-1);
  const trigger =
    focused && !slashOpen && isTextType(type) && type !== 'code' && (text.includes('[[') || text.includes('@'))
      ? pageTrigger(text, Math.min(caretPos, text.length))
      : null;
  const pickOptions: LinkOption[] = trigger && trigger.start !== dismissedAt ? linkOptions(trigger.query, { create: true }) : [];
  // `@` closes when nothing matches and a space was typed (it was just an "@" in a sentence).
  const pickerOpen =
    !!trigger && trigger.start !== dismissedAt &&
    (trigger.kind === '[[' || pickOptions.some((o) => o.kind === 'page') || !trigger.query.includes(' '));
  // Phone: the block's text with its open menu stays above the keyboard.
  const textBox = useRef<any>(null);
  useKeepVisible(textBox, slashOpen || pickerOpen);
  /** The block's text: the `/` menu and the page picker float under it (or above, without room below). */
  const textAnchor = useCallback(() => textBox.current, []);
  /** The code block's box: its language dropdown floats under its right edge. */
  const codeBox = useRef<any>(null);
  const langLabel = useRef<any>(null);
  // The language menu hangs from its label; the block is the fallback.
  const codeAnchor = useCallback(() => langLabel.current ?? codeBox.current, []);
  const pickerKey = trigger ? `${trigger.start}:${trigger.query}` : '';
  const [seenPickerKey, setSeenPickerKey] = useState('');
  if (pickerKey !== seenPickerKey) {
    // A new query highlights the first option again (state reset during render, no effect).
    setSeenPickerKey(pickerKey);
    setPickIndex(0);
  }

  /**
   * Replace the trigger text with a link to the chosen page. `@Name` for a page that doesn't exist yet
   * creates the page itself instead (a sub-page block, no link): on a line of its own the block becomes
   * that page; inside a sentence the name stays as plain text and the page goes right below.
   * `[[Name` always links (a new page is created first, as its owner block).
   */
  function pickPage(o: LinkOption | undefined) {
    if (!trigger || !o) return;
    const cur = draftRef.current;
    const end = Math.min(caretPos, cur.length);
    if (trigger.kind === '@' && o.kind === 'new') {
      const before = cur.slice(0, trigger.start);
      const tail = cur.slice(end);
      const b = getBlock(id);
      if (!b) return;
      if (!before.trim() && !tail.trim()) {
        convertToSubpage(id, o.title);
        const next = addBlock(b.pageId, id, { indent: b.indent });
        editor.setFocus(focusReq(next, 0));
      } else {
        addSubpage(b.pageId, id, o.title);
        writeText(before + o.title + tail);
        const caret = before.length + o.title.length;
        setCaretPos(caret);
        editor.setFocus(focusReq(id, caret));
      }
      return;
    }
    const link = optionHref(o, id);
    if (!link) return;
    const md = linkMarkdown(link.label, link.href);
    const tail = cur.slice(end);
    const sep = tail.startsWith(' ') ? '' : ' ';
    const value = cur.slice(0, trigger.start) + md + sep + tail;
    const caret = trigger.start + md.length + sep.length;
    writeText(value);
    setCaretPos(caret);
    editor.setFocus(focusReq(id, caret));
  }

  /** ⌘/Ctrl+K: link the selection (or insert a link at the caret). */
  function openLinkMenu() {
    const el = inputRef.current;
    // Web: read the live selection (onSelectionChange can lag behind a keyboard/mouse selection).
    const { start, end } = typeof el?.selectionStart === 'number' ? { start: el.selectionStart, end: el.selectionEnd } : sel.current;
    editor.openLink({
      text: draftRef.current,
      start,
      end,
      afterBlockId: id,
      apply: (value, caret) => {
        updateBlock(id, { text: value });
        editor.setFocus(focusReq(id, caret));
      },
    });
  }

  useEffect(() => {
    if (!handover) return;
    // The new field never took the keyboard (it went to something else): let go anyway.
    const h = setTimeout(() => setHandover(false), 1000);
    return () => {
      clearTimeout(h);
      forwarded.current = null;
    };
  }, [handover]);

  // Focus + caret placement whenever this block is asked to take focus (a new request has a new `n`);
  // the request itself is read when the effect runs. Returns the retry timer.
  const takeFocus = useEffectEvent(() => {
    if (!editor.focus) return;
    nativeRef.current = draftRef.current;
    forwarded.current = null;
    const req = editor.focus;
    const tryFocus = (retry: boolean) => {
      const el = inputRef.current;
      // Read late: keys forwarded from the previous field (forwardIfStale) move the caret on.
      const len = draftRef.current.length;
      const caret = req.caret === 'end' ? len : Math.min(req.caret, len);
      if (!el) return;
      if (retry && hasFocus(el)) return; // user is already typing – don't move the caret
      el.focus();
      setCaret(el, caret);
      sel.current = { start: caret, end: caret };
    };
    tryFocus(false);
    return setTimeout(() => tryFocus(true), 30);
  });
  const focusN = editor.focus?.n;
  useEffect(() => {
    if (!focused || focusN === undefined) return;
    const h = takeFocus();
    return () => clearTimeout(h);
  }, [focused, focusN]);

  // Another query: the first match is highlighted again.
  const [slashFor, setSlashFor] = useState(slashQuery);
  if (slashFor !== slashQuery) {
    setSlashFor(slashQuery);
    setSlashIndex(0);
  }

  const focusMe = (caret: number | 'end' = 'end') => editor.setFocus(focusReq(id, caret));

  async function pick(newType: BlockType) {
    const b = getBlock(id);
    if (!b) return;
    if (newType === 'divider') {
      updateBlock(id, { type: 'divider', text: '' });
      const next = addBlock(b.pageId, id, { indent: b.indent });
      editor.setFocus(focusReq(next, 0));
    } else if (newType === 'page') {
      const child = convertToSubpage(id);
      editor.setFocus(null);
      router.push(`/page/${child}?focusTitle=1` as any);
    } else if (newType === 'table') {
      convertToTable(id);
      editor.setFocus(focusReq(id, 0));
    } else if (newType === 'image') {
      updateBlock(id, { text: '' });
      editor.setFocus(null);
      const img = await pickImage().catch(() => null);
      if (img) {
        updateBlock(id, { type: 'image', image: img.src, imageAspect: img.aspect, imageWidth: 1 });
        const next = addBlock(b.pageId, id, { indent: b.indent });
        editor.setFocus(focusReq(next, 0));
      } else {
        editor.setFocus(focusReq(id, 0));
      }
    } else {
      updateBlock(id, { type: newType, text: '' });
      editor.setFocus(focusReq(id, 0));
    }
  }

  /**
   * Focus already moved to another block but the OS still delivers keys here (iOS focus handoff lag):
   * `value` (a change of this field) or a Return (`submit`) goes to the focused block, at its caret.
   * Known gaps (docs/architecture.md, Known limits): a Backspace during the handoff is ignored (onKeyPress returns early),
   * and forwarded text is dropped by native if a key reaches the new field before that text was applied there.
   */
  function forwardIfStale(value: string | null, submit: boolean): boolean {
    const f = editor.getFocus();
    if (!f || f.id === id) return false;
    const target = getBlock(f.id);
    if (!target) return true;
    if (forwarded.current?.n !== f.n) {
      const start = f.caret === 'end' ? target.text.length : f.caret;
      forwarded.current = { n: f.n, at: start };
    }
    const fw = forwarded.current;
    if (value !== null) {
      const r = forwardChange([nativeRef.current, draftRef.current], value, target.text, fw.at);
      nativeRef.current = value;
      if (r) {
        updateBlock(f.id, { text: r.text });
        fw.at = r.at;
        f.caret = r.at; // the new field puts its caret after the forwarded keys (if it hasn't yet)
      }
    }
    if (submit) {
      const t = getBlock(f.id)?.text ?? '';
      const next = splitLines(f.id, [t.slice(0, fw.at), t.slice(fw.at)]);
      if (next) editor.setFocus(next);
    }
    return true;
  }

  /** Turn pasted Markdown (or blocks converted from HTML) into blocks at the cursor. */
  function pasteMarkdown(markdown: string, before: string, after: string) {
    pasteBlocks(parseMarkdown(markdown) as PasteBlock[], before, after);
  }

  /** Blocks copied in this app go after this block (an empty text block is replaced). */
  function pasteCopied(items: ClipBlock[], empty: boolean) {
    const b = getBlock(id);
    if (!b) return;
    const r = pasteClipBlocks(b.pageId, id, items, b.indent);
    if (empty && type === 'text' && r.ids.length) removeBlock(id);
    const last = getBlock(r.ids[r.ids.length - 1] ?? '');
    editor.setFocus(last && isTextType(last.type) ? focusReq(r.ids[r.ids.length - 1], 'end') : null);
    if (r.nested) editor.notify('A page can’t be pasted into itself or one of its sub-pages – it stays in the Trash.');
    else if (r.asTitles) editor.notify(`${r.asTitles} sub-page${r.asTitles === 1 ? '' : 's'} pasted as a link.`);
  }

  function pasteBlocks(blocks: PasteBlock[], before: string, after: string) {
    if (!blocks.length) return writeText(before + after);
    const r = insertPasted(id, before, after, blocks);
    editor.setFocus(focusReq(r.id, r.caret));
  }

  // Web/desktop: intercept paste before the text lands in the field.
  const onPaste = useEffectEvent((el: HTMLTextAreaElement, e: ClipboardEvent) => {
    if (type === 'code') return; // code blocks take text as-is
    const copied = e.clipboardData ? readBlocks(e.clipboardData) : null;
    if (copied) {
      e.preventDefault();
      return pasteCopied(copied, !el.value);
    }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const html = e.clipboardData?.getData('text/html') ?? '';
    const before = el.value.slice(0, el.selectionStart ?? 0);
    const after = el.value.slice(el.selectionEnd ?? 0);
    // A URL pasted over selected text links that text.
    const href = asUrl(text);
    if (href && (el.selectionEnd ?? 0) > (el.selectionStart ?? 0) && !html.includes('<img')) {
      e.preventDefault();
      const r = wrapLink(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, href);
      writeText(r.text);
      editor.setFocus(focusReq(id, r.caret));
      return;
    }
    // Markdown in text/plain (Claude's copy button, .md files) or rich text/html (Jira,
    // Confluence, a selection in Claude chat or a web page) – whichever kept more structure.
    const choice = choosePaste(text, html ? htmlToBlocks(html) : null, before.trim() === '');
    if (choice.kind === 'native') return; // normal inline paste
    e.preventDefault();
    if (choice.kind === 'inline') {
      writeText(before + choice.text + after);
      editor.setFocus(focusReq(id, before.length + choice.text.length));
    } else pasteBlocks(choice.blocks as PasteBlock[], before, after);
  });
  // Re-attached when the type changes: the field may be a different element then.
  useEffect(() => {
    const el = inputRef.current;
    if (!focused || Platform.OS !== 'web' || !el?.addEventListener) return;
    const listener = (e: ClipboardEvent) => onPaste(el, e);
    el.addEventListener('paste', listener);
    return () => el.removeEventListener('paste', listener);
  }, [focused, type]);

  function onChangeText(value: string) {
    if (Platform.OS !== 'web') {
      if (forwardIfStale(value, false)) return;
      nativeRef.current = value;
      const prev = draftRef.current;
      // A URL pasted over selected text links that text.
      const { start: s0, end: s1 } = sel.current;
      if (type !== 'code' && s1 > s0) {
        const inserted = value.slice(s0, value.length - (prev.length - s1));
        const href = asUrl(inserted);
        if (href && value === prev.slice(0, s0) + inserted + prev.slice(s1)) {
          const r = wrapLink(prev, s0, s1, href);
          writeText(r.text);
          return editor.setFocus(focusReq(id, r.caret));
        }
      }
      // Native paste: find the inserted chunk; multi-line or Markdown-at-start → blocks.
      if (type !== 'code' && value.length - prev.length > 1) {
        const { before, inserted, after } = textChange(prev, value);
        if (inserted.includes('\n') || (before.trim() === '' && looksLikeMarkdown(inserted))) {
          return pasteMarkdown(inserted, before, after);
        }
      }
    }
    const el = inputRef.current;
    // Shift+Enter (onKeyPress) puts a line break into the block; only line breaks typed now
    // (Enter, a paste) split it – soft line breaks already in the text stay.
    const soft = softBreak.current;
    softBreak.current = false;
    const webCaret = Platform.OS === 'web' && typeof el?.selectionStart === 'number' ? (el.selectionStart as number) : undefined;
    const lines = type !== 'code' ? splitOnInput(draftRef.current, value, { caret: webCaret, soft }) : null;
    if (lines) {
      // Enter (a single new line) while the page picker is open picks the highlighted page.
      if (pickerOpen && value.length === draftRef.current.length + 1) {
        return pickPage(pickOptions[pickIndex]);
      }
      if (slashOpen) {
        const options = filterOptions(slashQuery);
        if (options[slashIndex]) pick(options[slashIndex].type);
        return;
      }
      const f = splitLines(id, lines);
      if (f) editor.setFocus(f);
      return;
    }
    // Web: the caret after this change (the page picker reads it on this render).
    const caretNow =
      Platform.OS === 'web' && typeof el?.selectionStart === 'number' ? el.selectionStart : sel.current.start + value.length - draftRef.current.length;
    if (type === 'code' && fenceFresh.current) {
      const fenced = typedFenceLang(value);
      fenceFresh.current = /^[A-Za-z]*$/.test(value);
      if (fenced) {
        writeText('');
        updateBlock(id, { lang: fenced });
        return editor.setFocus(focusReq(id, 0));
      }
    }
    if (langMenu.open && type === 'code') langMenu.close();
    const f = applyShortcut(id, draftRef.current, value, caretNow);
    if (f) {
      fenceFresh.current = getBlock(id)?.type === 'code' && /^[A-Za-z]*$/.test(getBlock(id)?.text ?? '');
      return editor.setFocus(f);
    }
    if (Platform.OS === 'web' && typeof el?.selectionStart === 'number') setCaretPos(el.selectionStart);
    writeText(value);
  }

  // Native: Return arrives as a submit (no newline ever enters the text field), so
  // there is no race between the native text and our split.
  function onSubmit() {
    if (forwardIfStale(null, true)) return;
    if (pickerOpen) return pickPage(pickOptions[pickIndex]);
    if (slashOpen) {
      const options = filterOptions(slashQuery);
      if (options[slashIndex]) pick(options[slashIndex].type);
      return;
    }
    const { start, end } = sel.current;
    const cur = draftRef.current;
    const f = splitLines(id, [cur.slice(0, start), cur.slice(end)]);
    if (f) editor.setFocus(f);
  }

  /** Selection to restore once the input shows a value we changed (code indentation). */
  const pendingSel = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const p = pendingSel.current;
    const el = inputRef.current;
    if (!p || !el) return;
    pendingSel.current = null;
    if (typeof el.setSelectionRange === 'function') el.setSelectionRange(p.start, p.end);
    else el.setSelection?.(p.start, p.end);
    sel.current = p;
  });

  /** Text and selection of the field (web: live – onSelectionChange can lag behind). */
  function liveSelection() {
    const el = inputRef.current;
    const live = Platform.OS === 'web' && typeof el?.selectionStart === 'number';
    return { text: draftRef.current, start: live ? (el.selectionStart as number) : sel.current.start, end: live ? (el.selectionEnd as number) : sel.current.end };
  }

  /** Bold / italic / … on the selection (one undo step), or Link…; the selection stays on the same words. */
  function runFormat(action: FormatAction) {
    if (type === 'code') return;
    if (action === 'link') return openLinkMenu();
    const { text: cur, start, end } = liveSelection();
    const r = toggleFormat(cur, start, end, action);
    if (r.text !== cur) {
      breakUndoStep();
      writeText(r.text);
    }
    pendingSel.current = { start: r.start, end: r.end };
    lastSelection[id] = pendingSel.current;
    rerender((n) => n + 1);
  }
  const runFormatRef = useRef(runFormat);
  const liveSelectionRef = useRef(liveSelection);
  useLayoutEffect(() => {
    runFormatRef.current = runFormat;
    liveSelectionRef.current = liveSelection;
  });

  // While editing, this field is what the format toolbars act on (not code: Markdown is literal there).
  const formatsOn = focused && isTextType(type) && type !== 'code';
  useEffect(() => {
    if (!formatsOn) return;
    const target: FormatTarget = {
      element: () => (Platform.OS === 'web' ? inputRef.current : null),
      selection: () => liveSelectionRef.current(),
      run: (a) => runFormatRef.current(a),
    };
    setFormatTarget(target);
    return () => clearFormatTarget(target);
  }, [formatsOn]);

  function indentCode(outdent: boolean) {
    const el = inputRef.current;
    const live = typeof el?.selectionStart === 'number';
    const start: number = live ? el.selectionStart : sel.current.start;
    const end: number = live ? el.selectionEnd : sel.current.end;
    const r = codeIndent(draftRef.current, start, end, outdent);
    if (r.text !== draftRef.current) writeText(r.text);
    pendingSel.current = { start: r.start, end: r.end };
    rerender((n) => n + 1);
  }

  // Keys are listed for users in src/lib/shortcuts.ts (Settings → Keyboard shortcuts) – keep it current.
  function onKeyPress(e: any) {
    // Focus already moved on (see forwardIfStale): the keys are the new block's, not this one's.
    const owner = editor.getFocusId();
    if (Platform.OS !== 'web' && owner && owner !== id) return;
    const key: string = e.nativeEvent.key;
    const ne = e.nativeEvent;
    const { start, end } = sel.current;
    // The language dropdown is open: ↑/↓, Enter / Tab and Esc are its keys.
    if (type === 'code' && langMenu.onKey(key, !!ne.shiftKey)) {
      e.preventDefault?.();
      return;
    }
    const enter = key === 'Enter' ? enterAction(type, { shift: ne.shiftKey, mod: ne.metaKey || ne.ctrlKey, alt: ne.altKey }) : null;
    softBreak.current = enter === 'newline' && type !== 'code';
    // ⌘/Ctrl+B · I · E · Shift+X · Shift+H: bold, italic, code, strikethrough, highlight.
    const fmt = type !== 'code' ? formatForKey(ne, isApple) : null;
    if (fmt) {
      e.preventDefault?.();
      return runFormat(fmt);
    }
    if ((key === 'k' || key === 'K') && (ne.metaKey || ne.ctrlKey) && !ne.altKey && type !== 'code') {
      e.preventDefault?.();
      return openLinkMenu();
    }
    // ⌘/Ctrl+Enter with the caret inside a link opens it (code: leaves the block, below).
    if (enter === 'openLink') {
      const el = inputRef.current;
      const caret = typeof el?.selectionStart === 'number' ? el.selectionStart : start;
      const href = linkAt(draftRef.current, caret);
      e.preventDefault?.();
      if (!href) return;
      const pid = pageIdOf(href);
      if (pid) return router.push(`/page/${pid}` as any);
      const safe = safeHref(href);
      if (safe) openUrl(safe);
      return;
    }
    // ⌘/Ctrl/Alt+Shift+↑/↓ moves the block and ⌘/Ctrl+. opens its menu (PageEditor): not caret moves.
    if ((key === 'ArrowUp' || key === 'ArrowDown') && ne.shiftKey && (ne.metaKey || ne.ctrlKey || ne.altKey)) return;
    if (pickerOpen) {
      const n = Math.max(1, pickOptions.length);
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault?.();
        return setPickIndex((i) => (i + (key === 'ArrowDown' ? 1 : n - 1)) % n);
      }
      if (key === 'Escape') {
        e.preventDefault?.();
        return setDismissedAt(trigger!.start);
      }
      if (key === 'Tab') {
        e.preventDefault?.();
        return pickPage(pickOptions[pickIndex]);
      }
    }
    if (slashOpen) {
      const n = filterOptions(slashQuery).length;
      if (key === 'ArrowDown') {
        e.preventDefault?.();
        return setSlashIndex((i) => (i + 1) % Math.max(1, n));
      }
      if (key === 'ArrowUp') {
        e.preventDefault?.();
        return setSlashIndex((i) => (i - 1 + n) % Math.max(1, n));
      }
      if (key === 'Escape') {
        e.preventDefault?.();
        return updateBlock(id, { text: '' });
      }
      if (key === 'Tab' && !ne.shiftKey) {
        // Tab picks the highlighted type, like Enter (and like the page picker).
        e.preventDefault?.();
        const options = filterOptions(slashQuery);
        if (options[slashIndex]) pick(options[slashIndex].type);
        return;
      }
    }
    if (enter) {
      // Shift+Enter: the field inserts the line break, onChangeText keeps it in the block (softBreak).
      if (enter === 'leaveCode') {
        e.preventDefault?.();
        const b = getBlock(id)!;
        const next = addBlock(b.pageId, id, { indent: b.indent });
        return editor.setFocus(focusReq(next, 0));
      }
      return;
    }
    if (key === 'Backspace' && start === 0 && end === 0) {
      const f = backspaceAtStart(id);
      if (f) {
        e.preventDefault?.();
        editor.setFocus(f);
      }
      return;
    }
    if (key === 'Tab') {
      e.preventDefault?.();
      // Code: Tab / Shift+Tab indent the caret's (or selected) lines; Esc then Tab leaves the block.
      if (type === 'code') return indentCode(ne.shiftKey);
      indent(id, ne.shiftKey ? -1 : 1);
      return;
    }
    if (key === 'ArrowUp' && start === 0 && end === 0) {
      const p = prevTextBlock(id);
      if (p) {
        e.preventDefault?.();
        editor.setFocus(focusReq(p, 'end'));
      }
      return;
    }
    if (key === 'ArrowDown' && start === draftRef.current.length && end === draftRef.current.length) {
      const n = nextTextBlock(id);
      if (n) {
        e.preventDefault?.();
        editor.setFocus(focusReq(n, 0));
      }
      return;
    }
    if (key === 'Escape') {
      // Esc stops editing and selects the block (Shift+↑/↓ then extends the selection).
      e.preventDefault?.();
      inputRef.current?.blur();
      editor.selectEditingBlock(id);
    }
  }

  /** Enter / Space on a divider or image (they don't edit): select it – then ⌘/Ctrl+. for its menu, Alt+←/→ resizes. */
  const selectOnKey =
    Platform.OS === 'web'
      ? {
          onKeyDown: (e: any) => {
            if ((e.key !== 'Enter' && e.key !== ' ') || e.metaKey || e.ctrlKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            editor.selectBlock(id, 'only');
          },
        }
      : {};

  const style = textStyle(type, t);
  const checked = !!row.checked;
  const doneStyle: TextStyle = (type === 'todo' || type === 'task') && checked ? { color: t.muted, textDecorationLine: 'line-through' } : {};
  const placeholder = PLACEHOLDER[type] ?? (focused ? "Type '/' for commands" : '');

  // Code with a language, edited on web: the mirror under the field shows the colours (CodeBlock.tsx).
  const overlay = editing && type === 'code' && codeOverlay && !!text && !!tokenizeCode(text, lang);
  const overlayProps = overlay ? overlayInputProps(t, dark) : null;

  const renderText = (footer: React.ReactNode) => {
    // The hidden mirror gives the input its height on every platform.
    return (
      <View ref={textBox} style={{ flex: 1, minWidth: 0 }}>
        {editing ? (
          <View>
            {overlay ? (
              <CodeText text={text} lang={lang} style={style} suffix={text.endsWith('\n') ? ' ' : ''} />
            ) : (
              <Text style={[style, { opacity: 0 }]}>{(text || placeholder || ' ') + (text.endsWith('\n') ? ' ' : '')}</Text>
            )}
            <TextInput
              {...(overlayProps?.extra ?? {})}
              ref={inputRef}
              autoFocus
              value={text}
              onChangeText={onChangeText}
              onKeyPress={onKeyPress}
              onSelectionChange={(e) => {
                const s = e.nativeEvent.selection;
                if (type === 'code') langMenu.onSelection();
                sel.current = s;
                lastSelection[id] = s;
                formatSelectionChanged();
                if (s.end !== caretPos && (draftRef.current.includes('[[') || draftRef.current.includes('@'))) setCaretPos(s.end);
              }}
              onBlur={() => {
                // Native: the new field has the keyboard now; keys typed before were forwarded already.
                setHandover(false);
                fenceFresh.current = false;
                setTimeout(() => {
                  // The due-date dialog opened from this block's date button: the block stays the one being edited.
                  if (dueFromEdit.current) return;
                  if (editor.getFocusId() === id && !hasFocus(inputRef.current)) {
                    editor.setFocus(null);
                  }
                }, 150);
              }}
              multiline
              scrollEnabled={false}
              submitBehavior={Platform.OS !== 'web' && type !== 'code' ? 'submit' : 'newline'}
              onSubmitEditing={Platform.OS !== 'web' && type !== 'code' ? onSubmit : undefined}
              autoCorrect={type !== 'code'}
              autoCapitalize={type === 'code' ? 'none' : 'sentences'}
              spellCheck={type !== 'code'}
              placeholder={placeholder}
              placeholderTextColor={t.faint}
              style={[
                style,
                doneStyle,
                {
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  padding: 0,
                  margin: 0,
                  textAlignVertical: 'top',
                  includeFontPadding: false,
                },
                Platform.OS === 'web' ? ({ outlineStyle: 'none', resize: 'none', overflow: 'hidden' } as any) : null,
                overlayProps?.style,
              ]}
            />
          </View>
        ) : (
          <Pressable
            onPress={() => focusMe('end')}
            onLongPress={() => editor.openMenu(id)}
            delayLongPress={350}
            {...webData({ ...selectableText, blockstop: '' })}
          >
            {text ? (
              type === 'code' ? (
                <CodeText text={text} lang={lang} style={style} />
              ) : (
                <InlineMarkdown text={text} theme={t} style={{ ...style, ...doneStyle }} />
              )
            ) : (
              <Text style={[style, { color: t.faint }]}>{PLACEHOLDER[type] ?? ' '}</Text>
            )}
          </Pressable>
        )}
        {footer}
        {slashOpen && <SlashMenu query={slashQuery} active={slashIndex} onPick={pick} anchor={textAnchor} t={t} />}
        {pickerOpen && <PagePicker options={pickOptions} active={pickIndex} onPick={pickPage} onHover={setPickIndex} anchor={textAnchor} />}
      </View>
    );
  };

  // Every text type renders the same element tree (wrapper › [marker] › text › [extra]), so changing
  // the type (Markdown shortcut, slash menu, toolbar) keeps the focused TextInput mounted: the caret
  // and keystrokes typed during the change stay in this block.
  let body: React.ReactNode;
  let marker: React.ReactNode = null;
  let extra: React.ReactNode = null;
  let footer: React.ReactNode = null;
  let wrap: ViewStyle = { flexDirection: 'row' };
  switch (type) {
    case 'bullet':
      marker = <Text style={[style, { width: 22, textAlign: 'center' }]}>{BULLETS[indentLevel % 3]}</Text>;
      break;
    case 'numbered':
      marker = <Text style={[style, { minWidth: 22, paddingRight: 4, textAlign: 'right' }]}>{number}.</Text>;
      break;
    case 'todo':
    case 'task':
      marker = (
        <Checkbox
          checked={checked}
          round={type === 'task'}
          color={type === 'task' ? spaceColor : undefined}
          label={(type === 'task' ? 'To-do: ' : '') + (inlineText(parseInline(text)).trim() || PLACEHOLDER[type] || '')}
          t={t}
          onToggle={() => updateBlock(id, { checked: !checked })}
        />
      );
      extra = (
        <>
          {type === 'task' && !!row.due && (
            <View style={{ height: style.lineHeight, justifyContent: 'center', marginLeft: 8, flexShrink: 0 }}>
              <DueLabel due={String(row.due)} checked={checked} spaceColor={spaceColor} onPress={() => setDueOpen(true)} />
            </View>
          )}
          {type === 'task' && !row.due && (
            // A to-do without a date shows the date button while it is edited. Its room is always
            // kept, so the text doesn't re-wrap when the button comes and goes.
            <View style={{ height: style.lineHeight, width: 21, justifyContent: 'center', marginLeft: 8, flexShrink: 0 }}>
              {focused && (
                <DueButton
                  keepFocus
                  // Tab stays indent / outdent while editing; ⌘/Ctrl+. → Due date… is the keyboard way.
                  tabIndex={-1}
                  onPress={() => {
                    dueFromEdit.current = true;
                    // Phone: the keyboard would cover the calendar.
                    if (Platform.OS !== 'web') Keyboard.dismiss();
                    setDueOpen(true);
                  }}
                />
              )}
            </View>
          )}
          {dueOpen && (
            <DueDateModal
              blockId={id}
              onClose={() => {
                setDueOpen(false);
                if (!dueFromEdit.current) return;
                dueFromEdit.current = false;
                // Web: the dialog hands focus back to the field. Phone: bring the keyboard back.
                if (Platform.OS !== 'web') editor.setFocus(focusReq(id, sel.current.end));
              }}
              // The date label it was opened from is gone (date cleared): back to the block's text.
              fallbackFocus={() => {
                const row = rowNode.current;
                return row?.querySelector?.('[data-blockstop]') ?? (row ? tabbables(row)[0] : null);
              }}
            />
          )}
        </>
      );
      break;
    case 'quote':
      wrap = { flexDirection: 'row', borderLeftWidth: 3, borderLeftColor: t.text, paddingLeft: 12 };
      break;
    case 'code':
      // The top band holds the language label, so it never covers the first line.
      wrap = { flexDirection: 'row', backgroundColor: t.codeBg, borderRadius: 6, padding: 14, paddingTop: LABEL_BAND };
      extra = <LanguageLabel lang={lang} menu={langMenu} shown={focused || (editor.isWide && hover)} wide={editor.isWide} labelRef={langLabel} />;
      footer = focused && (
        <Text style={{ color: t.muted, fontSize: 11, marginTop: 6 }}>
          {Platform.OS === 'web' ? 'Tab indents · ⌘/Ctrl + Enter to leave the code block' : 'Use the toolbar to add a block below'}
        </Text>
      );
      break;
  }
  switch (type) {
    case 'divider':
      body = (
        <Pressable
          onLongPress={() => editor.openMenu(id)}
          accessibilityLabel="Divider"
          {...selectOnKey}
          style={{ paddingVertical: 10 }}
        >
          <View style={{ height: 1, backgroundColor: t.border }} />
        </Pressable>
      );
      break;
    case 'image':
      body = (
        <ImageBlock
          id={id}
          src={String(row.image ?? '')}
          widthFraction={Number(row.imageWidth ?? 1)}
          aspect={Number(row.imageAspect ?? 1.5)}
          containerWidth={containerWidth - indentLevel * INDENT}
          onLongPress={() => editor.openMenu(id)}
          keyProps={selectOnKey}
        />
      );
      break;
    case 'table':
      body = <TableBlock id={id} width={containerWidth - indentLevel * INDENT} />;
      break;
    case 'page':
      body = <SubpageLink pageId={String(row.childPageId)} t={t} onLongPress={() => editor.openMenu(id)} />;
      break;
    default:
      body = (
        <>
          <View ref={type === 'code' ? codeBox : undefined} style={wrap}>
            {marker}
            {renderText(footer)}
            {extra}
          </View>
          {type === 'code' && langMenu.open && <LanguageDropdown lang={lang} menu={langMenu} wide={editor.isWide} anchor={codeAnchor} />}
        </>
      );
  }

  const topSpace = type === 'h1' ? 18 : type === 'h2' ? 14 : type === 'h3' ? 10 : 1;
  const showGutter = editor.isWide && (hover || focused);

  const dragging = !!editor.dragGroup?.includes(id);
  const isSelected = editor.selected.includes(id);

  return (
    <Pressable
      ref={(view) => {
        rowNode.current = view as unknown as HTMLElement | null;
        editor.registerRow(id, view);
      }}
      onLayout={(e) => editor.registerLayout(id, e.nativeEvent.layout.y, e.nativeEvent.layout.height)}
      // Not a tab stop (it does nothing on Enter): Tab goes block text to block text.
      tabIndex={-1}
      style={{
        flexDirection: 'row',
        paddingLeft: indentLevel * INDENT,
        marginTop: topSpace,
        paddingVertical: 2,
        opacity: dragging ? 0.35 : 1,
        borderRadius: 4,
        backgroundColor: isSelected ? t.accentSoft : 'transparent',
      }}
    >
      {editor.selecting && (
        <View style={{ width: 28, paddingTop: topSpace > 1 ? 6 : 3, marginLeft: -4 }}>
          <CheckBox checked={isSelected} round size={20} color={t.accent} ring={t.faint} mark={t.onAccent} />
        </View>
      )}
      {editor.reorderMode && (
        <View style={{ marginLeft: -6, marginRight: 4, paddingTop: topSpace > 1 ? 4 : 0 }}>
          <DragHandle id={id} size={30} />
        </View>
      )}
      {editor.isWide && !editor.reorderMode && (
        // Spans the block's full height, so the pointer anywhere beside a tall block (code,
        // image, table) keeps the row hovered; the controls sit at the first line.
        <View
          {...webData(GUTTER)}
          style={{
            position: 'absolute',
            left: indentLevel * INDENT - 52,
            top: 0,
            bottom: 0,
            width: 52,
            paddingTop: topSpace > 1 ? 4 : 2,
            flexDirection: 'row',
            alignItems: 'flex-start',
            opacity: showGutter || dragging ? 1 : 0,
          }}
        >
          <Pressable
            accessibilityLabel="Add block below"
            tabIndex={-1}
            onPress={() => {
              const b = getBlock(id)!;
              const next = addBlock(b.pageId, id, { indent: b.indent });
              editor.setFocus(focusReq(next, 0));
            }}
            style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 4 }}
          >
            {(showGutter || dragging) && <PlusIcon size={16} color={t.faint} />}
          </Pressable>
          <DragHandle id={id} onTap={() => editor.handleTap(id)} drawn={showGutter || dragging} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>{body}</View>
      {editor.selecting && (
        // In select mode a tap anywhere on the block toggles it (instead of editing/opening).
        <Pressable
          accessibilityLabel={isSelected ? 'Deselect block' : 'Select block'}
          onPress={() => editor.selectBlock(id, 'toggle')}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
      )}
    </Pressable>
  );
});

