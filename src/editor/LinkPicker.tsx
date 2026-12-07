/**
 * Link UI – one dropdown under the block: while typing `[[` / `@` it picks a page; for ⌘/Ctrl+K (also
 * "Link…" in the block menu, the selection toolbar and the phone toolbar) it has a field on top that
 * takes a URL or a page search. Both insert Markdown through the model: `[text](https://…)` or
 * `[Title](page:<id>)`.
 */
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';
import { addSubpage, getBlock, pageHref, searchPages, wrapLink } from '@/data/model';
import { asLooseUrl } from '@/lib/links';
import { LinkIcon, PageIcon, PlusIcon, useIconScale } from '@/ui/icons';
import { useSpaceTextColor } from '@/ui/spaceColors';
import { Theme, useTheme } from '@/ui/theme';
import { webData } from '@/lib/desktop';
import { afterModalsClose } from './focus';
import { type Anchor, FloatingMenu } from './Floating';

export type LinkOption =
  | { kind: 'url'; href: string }
  | { kind: 'page'; id: string; title: string; path: string[]; spaceId: string }
  /** "New page '<title>'" – or another create row with its own `label` / `hint` (Move to…: "New sub-page here"). */
  | { kind: 'new'; title: string; label?: string; hint?: string };

/** Options for a query: a URL (⌘K only), matching pages, then "New page '<query>'" (with `create`; not for `@`). */
export function linkOptions(query: string, opts: { url?: boolean; create?: boolean } = {}): LinkOption[] {
  const out: LinkOption[] = [];
  const href = opts.url ? asLooseUrl(query) : null;
  if (href) out.push({ kind: 'url', href });
  const pages = searchPages(query, href ? 3 : 8);
  for (const p of pages) out.push({ kind: 'page', ...p });
  const q = query.trim();
  if (opts.create && q && !href && !pages.some((p) => p.title.toLowerCase() === q.toLowerCase())) {
    out.push({ kind: 'new', title: q });
  }
  return out;
}

/**
 * The page a chosen option links to. "New page" creates a sub-page (owned by a new `page` block
 * after `afterBlockId`) through the model, so ownership stays intact; the link only points at it.
 */
export function optionHref(o: LinkOption, afterBlockId: string): { href: string; label: string } | null {
  if (o.kind === 'url') return { href: o.href, label: o.href };
  if (o.kind === 'page') return { href: pageHref(o.id), label: o.title };
  const b = getBlock(afterBlockId);
  if (!b) return null;
  const { childPageId } = addSubpage(b.pageId, afterBlockId, o.title);
  return { href: pageHref(childPageId), label: o.title };
}

function LinkOptionsList({
  options, active, onPick, onHover, empty,
}: {
  options: LinkOption[];
  active: number;
  onPick: (o: LinkOption) => void;
  onHover?: (i: number) => void;
  empty?: string;
}) {
  const t = useTheme();
  if (!options.length) return empty ? <Text style={{ color: t.muted, padding: 10, fontSize: 14 }}>{empty}</Text> : null;
  return (
    <>
      {options.map((o, i) => (
        <Pressable
          key={o.kind === 'page' ? o.id : o.kind}
          onPress={() => onPick(o)}
          {...({ onPointerEnter: () => onHover?.(i) } as any)}
          accessibilityRole="button"
          {...webData(i === active ? { menuactive: '' } : undefined)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 10,
            paddingVertical: 7,
            backgroundColor: i === active ? t.hover : 'transparent',
          }}
        >
          {o.kind === 'page' ? (
            <PageOption o={o} t={t} />
          ) : (
            <>
              <OptionIcon o={o} t={t} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 14 }}>
                  {o.kind === 'url' ? o.href : (o.label ?? `New page “${o.title}”`)}
                </Text>
                <Text numberOfLines={1} style={{ color: t.muted, fontSize: 12 }}>
                  {o.kind === 'url' ? 'Link to web page' : (o.hint ?? 'Sub-page of this page')}
                </Text>
              </View>
            </>
          )}
        </Pressable>
      ))}
    </>
  );
}

/**
 * A page row: its title, and its path (space / parents) in the colour of the space it lives in – the same text
 * colour as a link to it (readable on the menu and its highlight), so where the page lives shows at a glance.
 */
function PageOption({ o, t }: { o: Extract<LinkOption, { kind: 'page' }>; t: Theme }) {
  const spaceText = useSpaceTextColor(o.spaceId);
  return (
    <>
      <OptionIcon o={o} t={t} color={spaceText} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: t.text, fontSize: 14 }}>
          {o.title || 'Untitled'}
        </Text>
        <Text numberOfLines={1} {...webData({ pagepath: '' })} style={{ color: spaceText, fontSize: 12 }}>
          {o.path.slice(0, -1).join(' / ') || 'Space'}
        </Text>
      </View>
    </>
  );
}

function OptionIcon({ o, t, color }: { o: LinkOption; t: Theme; color?: string }) {
  const k = useIconScale(1.5); // a menu: grows with the labels, within limits
  const box = Math.round(26 * k);
  const p = { size: Math.round(14 * k), color: color ?? t.text };
  return (
    <View style={{ width: box, height: box, borderRadius: 5, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}>
      {o.kind === 'url' ? <LinkIcon {...p} /> : o.kind === 'page' ? <PageIcon {...p} /> : <PlusIcon {...p} />}
    </View>
  );
}

/** Where a dropdown hangs: under (or above) `anchor`, `dx` in from its left edge. */
type Place = { anchor: Anchor; dx?: number; keep?: boolean; dataSet?: Record<string, string> };

/**
 * The dropdown's one look (for `[[` / `@`, ⌘K and Move to…): a header, an optional field, the options – floating
 * over the page under its block (./Floating). Web: a click in it doesn't move keyboard focus before the pick.
 */
function LinkMenu({
  header, options, active, onPick, onHover, empty, input, rootRef, place,
}: {
  header: string;
  options: LinkOption[];
  active: number;
  onPick: (o: LinkOption) => void;
  onHover: (i: number) => void;
  empty: string;
  input?: ReactNode;
  rootRef?: React.Ref<View>;
  place: Place;
}) {
  const t = useTheme();
  return (
    <FloatingMenu anchor={place.anchor} dx={place.dx} keep={place.keep} dataSet={place.dataSet} width={360} boxRef={rootRef}>
      <Text style={{ color: t.muted, fontSize: 11, fontWeight: '600', paddingHorizontal: 10, paddingTop: 2, paddingBottom: 4 }}>{header}</Text>
      {input}
      <LinkOptionsList options={options} active={active} onPick={onPick} onHover={onHover} empty={empty} />
    </FloatingMenu>
  );
}

/** Dropdown under a block (or table cell) while typing `[[query` or `@query`. */
export function PagePicker({ anchor, ...p }: { options: LinkOption[]; active: number; onPick: (o: LinkOption) => void; onHover: (i: number) => void; anchor: Anchor }) {
  return <LinkMenu header="LINK TO PAGE" empty="No matching pages" place={{ anchor }} {...p} />;
}

/** What ⌘K edits: a text (block or table cell), the selection, and how to write the result back. */
export type LinkTarget = {
  text: string;
  start: number;
  end: number;
  /** Where "New page" puts the sub-page block: after this block, on its page. The menu shows under it. */
  afterBlockId: string;
  apply: (text: string, caret: number) => void;
};

const web = Platform.OS === 'web' && typeof document !== 'undefined';

/**
 * The dropdown with a search field on top (⌘K link, Move to…), floating under a block (`place`):
 * ↑/↓ choose, Enter or Tab picks (`onPick`, then `onClose`), Esc cancels (`onClose`, then `onCancel`),
 * a press outside (native: the field losing focus) just closes. `options` gets the query on each render.
 */
export function SearchMenu({
  header, placeholder, hint, options: optionsFor, onPick, onClose, onCancel, place,
}: {
  place: Place;
  header: string;
  placeholder: string;
  /** Screen-reader hint for the field. */
  hint: string;
  options: (query: string) => LinkOption[];
  onPick: (o: LinkOption) => void;
  onClose: () => void;
  onCancel?: () => void;
}) {
  const t = useTheme();
  const [query, setQueryState] = useState('');
  const [active, setActive] = useState(0);
  const setQuery = (q: string) => {
    setQueryState(q);
    setActive(0);
  };
  const options = optionsFor(query);
  const inputRef = useRef<any>(null);
  const rootRef = useRef<any>(null);
  /** Closed already (pick, Esc, press outside): later blurs and keys do nothing. */
  const done = useRef(false);
  const close = () => {
    if (done.current) return false;
    done.current = true;
    onClose();
    return true;
  };

  useEffect(() => {
    if (!web) return;
    // Focus the field once it's up – from the block menu only after that modal is gone (it traps focus).
    const timers: ReturnType<typeof setTimeout>[] = [];
    afterModalsClose(() => {
      for (const ms of [0, 60, 200]) {
        timers.push(
          setTimeout(() => {
            const el = inputRef.current as HTMLElement | null;
            if (done.current || !el) return;
            if (document.activeElement !== el) el.focus({ preventScroll: true });
          }, ms),
        );
      }
    });
    // A press outside the menu closes it; focus goes wherever that press puts it.
    const onDown = (e: PointerEvent) => {
      const root = rootRef.current as HTMLElement | null;
      if (root && !root.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('pointerdown', onDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = () => {
    if (close()) onCancel?.();
  };
  const choose = (o: LinkOption | undefined) => {
    if (!o || done.current) return;
    onPick(o);
    close();
  };

  const input = (
    <TextInput
      ref={inputRef}
      autoFocus
      value={query}
      onChangeText={setQuery}
      placeholder={placeholder}
      accessibilityLabel={placeholder}
      accessibilityHint={hint}
      placeholderTextColor={t.faint}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType={Platform.OS === 'ios' ? 'web-search' : 'default'}
      returnKeyType="go"
      submitBehavior="submit"
      onSubmitEditing={() => choose(options[active])}
      // Native: a tap elsewhere on the page ends it (taps on the options keep the field focused).
      onBlur={web ? undefined : () => close()}
      onKeyPress={(e: any) => {
        const key = e.nativeEvent.key;
        if (key === 'ArrowDown' || key === 'ArrowUp') {
          e.preventDefault?.();
          const n = Math.max(1, options.length);
          setActive((i) => (i + (key === 'ArrowDown' ? 1 : n - 1)) % n);
        } else if (key === 'Tab' && !e.nativeEvent.shiftKey) {
          e.preventDefault?.();
          choose(options[active]);
        } else if (key === 'Escape') {
          e.preventDefault?.();
          cancel();
        }
      }}
      style={[
        {
          color: t.text,
          fontSize: 15,
          marginHorizontal: 6,
          marginBottom: 4,
          paddingVertical: 6,
          paddingHorizontal: 8,
          borderWidth: 1,
          borderColor: t.border,
          borderRadius: 6,
        },
        web ? ({ outlineStyle: 'none' } as any) : null,
      ]}
    />
  );

  return (
    <LinkMenu
      rootRef={rootRef}
      // The block stays in sight (phone: above the keyboard); the menu takes the room under or above it.
      place={{ ...place, keep: true, dataSet: { linkmenu: '' } }}
      header={header}
      input={input}
      options={options}
      active={active}
      onPick={choose}
      onHover={setActive}
      empty={query.trim() ? 'No matching pages' : 'Type to search pages'}
    />
  );
}

/**
 * ⌘/Ctrl+K: the link dropdown with a field on top – paste a URL or search pages; wraps the selection
 * (or inserts the link at the caret). Esc puts the caret and selection back; a press outside just closes.
 */
export function LinkPrompt({ target, onClose, anchor, dx }: { target: LinkTarget; onClose: () => void; anchor: Anchor; dx?: number }) {
  /** Esc: put the caret and selection back where ⌘K was pressed. */
  const cancel = () => {
    const tg = target;
    const [a, b] = [Math.min(tg.start, tg.end), Math.max(tg.start, tg.end)];
    setTimeout(() => {
      tg.apply(tg.text, tg.end);
      if (!web || a === b) return;
      setTimeout(() => {
        const el = document.activeElement as HTMLTextAreaElement | null;
        if (el?.setSelectionRange && el.value === tg.text) el.setSelectionRange(a, b);
      }, 60);
    }, 30);
  };

  const pick = (o: LinkOption) => {
    const link = optionHref(o, target.afterBlockId);
    if (!link) return;
    const r = wrapLink(target.text, target.start, target.end, link.href, link.label);
    // After the menu (and its focused field) is gone, so the block / cell keeps the focus.
    setTimeout(() => target.apply(r.text, r.caret), 30);
  };

  return (
    <SearchMenu
      header="LINK"
      placeholder="Search pages or paste a link"
      hint="Arrow keys choose, Enter or Tab links, Escape cancels"
      options={(q) => linkOptions(q, { url: true, create: true })}
      onPick={pick}
      onClose={onClose}
      onCancel={cancel}
      place={{ anchor, dx }}
    />
  );
}
