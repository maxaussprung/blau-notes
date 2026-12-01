/**
 * Link UI: the page picker shown while typing `[[` / `@`, and the ⌘/Ctrl+K dialog (also "Link…" in the
 * block menu and the phone toolbar) that takes a URL or a page search. Both insert Markdown through
 * the model: `[text](https://…)` or `[Title](page:<id>)`.
 */
import React, { useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { addSubpage, getBlock, pageHref, searchPages, wrapLink } from '@/data/model';
import { asLooseUrl } from '@/lib/links';
import { Theme, useTheme } from '@/ui/theme';
import { useFocusOnOpen } from './focus';

export type LinkOption =
  | { kind: 'url'; href: string }
  | { kind: 'page'; id: string; title: string; path: string[] }
  | { kind: 'new'; title: string };

/** Options for a query: a URL (dialog only), matching pages, then "New page '<query>'". */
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

export function LinkOptionsList({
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
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 10,
            paddingVertical: 7,
            backgroundColor: i === active ? t.hover : 'transparent',
          }}
        >
          <OptionIcon o={o} t={t} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: t.text, fontSize: 14 }}>
              {o.kind === 'url' ? o.href : o.kind === 'page' ? o.title || 'Untitled' : `New page “${o.title}”`}
            </Text>
            <Text numberOfLines={1} style={{ color: t.muted, fontSize: 12 }}>
              {o.kind === 'url' ? 'Link to web page' : o.kind === 'page' ? o.path.slice(0, -1).join(' / ') || 'Space' : 'Sub-page of this page'}
            </Text>
          </View>
        </Pressable>
      ))}
    </>
  );
}

function OptionIcon({ o, t }: { o: LinkOption; t: Theme }) {
  return (
    <View style={{ width: 26, height: 26, borderRadius: 5, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: t.text, fontSize: 12 }}>{o.kind === 'url' ? '🔗' : o.kind === 'page' ? '📄' : '＋'}</Text>
    </View>
  );
}

/** Dropdown under a block while typing `[[query` or `@query`. */
export function PagePicker({ options, active, onPick, onHover }: { options: LinkOption[]; active: number; onPick: (o: LinkOption) => void; onHover: (i: number) => void }) {
  const t = useTheme();
  return (
    <View
      style={{
        marginTop: 4,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: 8,
        paddingVertical: 4,
        maxWidth: 360,
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 10,
        elevation: 3,
      }}
    >
      <Text style={{ color: t.muted, fontSize: 11, fontWeight: '600', paddingHorizontal: 10, paddingTop: 2, paddingBottom: 4 }}>LINK TO PAGE</Text>
      <LinkOptionsList options={options} active={active} onPick={onPick} onHover={onHover} empty="Type to search pages" />
    </View>
  );
}

/** What ⌘K edits: a text (block or table cell), the selection, and how to write the result back. */
export type LinkTarget = {
  text: string;
  start: number;
  end: number;
  /** Where "New page" puts the sub-page block: after this block, on its page. */
  afterBlockId: string;
  apply: (text: string, caret: number) => void;
};

/** ⌘/Ctrl+K: paste a URL or search pages; wraps the selection (or inserts the link at the caret). */
export function LinkDialog({ target, onClose }: { target: LinkTarget | null; onClose: () => void }) {
  const t = useTheme();
  const [query, setQueryState] = useState('');
  const [active, setActive] = useState(0);
  const [seen, setSeen] = useState<LinkTarget | null>(null);
  if (target !== seen) {
    // A new ⌘K starts empty (state reset during render, no effect).
    setSeen(target);
    setQueryState('');
    setActive(0);
  }
  const setQuery = (q: string) => {
    setQueryState(q);
    setActive(0);
  };
  const options = target ? linkOptions(query, { url: true, create: true }) : [];
  const selected = target ? target.text.slice(Math.min(target.start, target.end), Math.max(target.start, target.end)) : '';

  const inputRef = useRef<any>(null);
  // Focus the field once the dialog is up (autoFocus alone lost the race with the block's blur).
  useFocusOnOpen(!!target, () => inputRef.current, [target]);

  /** Esc / tap outside: close and put the caret (and selection) back where ⌘K was pressed. */
  const cancelled = useRef<LinkTarget | null>(null);
  const cancel = () => {
    const tg = target;
    if (tg && cancelled.current === tg) return; // Esc keydown, then the Modal's own Esc keyup
    cancelled.current = tg;
    onClose();
    if (tg) setTimeout(() => tg.apply(tg.text, tg.end), 30);
  };

  const choose = (o: LinkOption | undefined) => {
    if (!target || !o) return;
    const link = optionHref(o, target.afterBlockId);
    onClose();
    if (!link) return;
    const r = wrapLink(target.text, target.start, target.end, link.href, link.label);
    // After the dialog is gone: closing it hands focus back, which would undo our refocus.
    setTimeout(() => target.apply(r.text, r.caret), 30);
  };

  return (
    <Modal visible={!!target} transparent animationType="none" onRequestClose={cancel}>
      <Pressable onPress={cancel} tabIndex={-1} style={{ flex: 1, backgroundColor: t.overlay, padding: 16, paddingTop: Platform.OS === 'web' ? '12%' : 80 } as any}>
        <Pressable
          onPress={() => {}}
          tabIndex={-1}
          accessibilityRole="dialog"
          accessibilityLabel="Link"
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 440, maxHeight: '80%', alignSelf: 'center', overflow: 'hidden' }}
        >
          <View style={{ padding: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <Text style={{ color: t.muted, fontSize: 12, marginBottom: 6 }} numberOfLines={1}>
              {selected.trim() ? `Link “${selected.replace(/\s+/g, ' ').trim()}” to…` : 'Insert link'}
            </Text>
            <TextInput
              ref={inputRef}
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder="Paste a link or search pages"
              placeholderTextColor={t.faint}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={Platform.OS === 'ios' ? 'web-search' : 'default'}
              returnKeyType="go"
              onSubmitEditing={() => choose(options[active])}
              onKeyPress={(e: any) => {
                const key = e.nativeEvent.key;
                if (key === 'ArrowDown' || key === 'ArrowUp') {
                  e.preventDefault?.();
                  const n = Math.max(1, options.length);
                  setActive((i) => (i + (key === 'ArrowDown' ? 1 : n - 1)) % n);
                } else if (key === 'Escape') {
                  e.preventDefault?.();
                  cancel();
                }
              }}
              style={[
                { color: t.text, fontSize: 16, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: t.border, borderRadius: 8 },
                Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
              ]}
            />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ paddingVertical: 4 }}>
            <LinkOptionsList
              options={options}
              active={active}
              onPick={choose}
              onHover={setActive}
              empty={query.trim() ? 'No matching pages' : 'Type to search pages'}
            />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
