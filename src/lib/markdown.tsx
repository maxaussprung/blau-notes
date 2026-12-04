import { router } from 'expo-router';
import React, { useCallback, useSyncExternalStore } from 'react';
import { Platform, Text, TextStyle, useWindowDimensions, View } from 'react-native';
import { pageLinkState } from '@/data/model';
import { store } from '@/data/store';
import { openUrl } from './openUrl';
import { type Inline, pageIdOf, parseInline, safeHref } from './links';
import { PageIcon } from '@/ui/icons';
import { mono, Theme } from '@/ui/theme';

export { parseInline, tokenize } from './links';

/** Current title + liveness of a link target, re-rendered when either changes. */
function usePageLink(pageId: string): string {
  const subscribe = useCallback((cb: () => void) => {
    const id = store.addDidFinishTransactionListener(cb);
    return () => void store.delListener(id);
  }, []);
  const snap = () => {
    const s = pageLinkState(pageId);
    return `${s.state}\n${s.title}`;
  };
  return useSyncExternalStore(subscribe, snap, snap);
}

/**
 * Enter / Space on a focused link opens it. Links are nested <Text>s with role="link", which
 * react-native-web leaves to the browser (it expects a real <a href>), so nothing fired by keyboard.
 */
export function linkKeyProps(open: () => void): object {
  return {
    onKeyDown: (e: any) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation(); // not the block text around it (that would start editing)
      open();
    },
  };
}

/** U+2060 WORD JOINER: no line break between the page mark and the title's first word. */
const JOIN = '\u2060';
/** Web: browsers may still break after an inline box, so the mark and the first word don't wrap at all. */
const NO_BREAK = Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as object as TextStyle) : undefined;

/**
 * `[Title](page:id)`: the target's current title with a page mark; muted + struck through when trashed.
 * The mark is a drawn icon in an inline box that scales with the text (`size`), moved so that its optical
 * centre is the middle of a capital letter: on the web the box stands on the baseline (so it goes down a
 * little); iOS and Android hang an inline view below the baseline by a nearly fixed amount (so it goes up,
 * less in headings) – measured on the iOS simulator at 16–30 pt.
 */
function PageLink({ pageId, theme, fontSize }: { pageId: string; theme: Theme; fontSize: number }) {
  const [state, ...rest] = usePageLink(pageId).split('\n');
  const { fontScale } = useWindowDimensions();
  const title = rest.join('\n') || 'Untitled';
  if (state === 'missing') {
    return <Text style={{ color: theme.faint, fontStyle: 'italic' }}>Deleted page</Text>;
  }
  const trashed = state === 'trashed';
  const open = () => router.push(`/page/${pageId}` as any);
  const web = Platform.OS === 'web';
  const size = web ? fontSize : fontSize * fontScale; // native text follows the system text size
  const icon = Math.round(size * 0.95);
  const inset = icon * 0.1; // the sheet is narrower than the icon's box
  const gap = Math.round(size * 0.22);
  const drop = Math.round((web ? size * 0.14 : size * 0.07 - 3.1) * 2) / 2;
  const first = /^\s*\S*/.exec(title)![0];
  return (
    <Text
      accessibilityRole="link"
      onPress={open}
      {...linkKeyProps(open)}
      style={{
        color: trashed ? theme.muted : theme.text,
        fontWeight: '500',
        // Like a web link, but quieter: the page's title in text colour with a light blue underline.
        // (A sub-page block in the tree is the page itself; this is only a reference to it.)
        textDecorationLine: trashed ? 'line-through' : 'underline',
        textDecorationColor: trashed ? theme.border : theme.linkUnderline,
        ...(Platform.OS === 'web' ? ({ textUnderlineOffset: '3px', textDecorationThickness: '1.5px' } as object) : null),
      } as TextStyle}
    >
      {/* The mark never ends a line on its own: it is tied to the title's first word. */}
      <Text style={NO_BREAK}>
        <View style={{ width: icon - 2 * inset + gap, height: icon, transform: [{ translateY: drop }] }}>
          <View style={{ marginLeft: -inset }}>
            <PageIcon size={icon} color={theme.muted} />
          </View>
        </View>
        {JOIN + first}
      </Text>
      {title.slice(first.length)}
    </Text>
  );
}

/** Renders inline markdown (nested bold, italic, code, strike, highlight, links, page links, bare URLs) as nested <Text>. */
export function InlineMarkdown({ text, theme, style }: { text: string; theme: Theme; style?: TextStyle }) {
  const fontSize = style?.fontSize ?? 16;
  const render = (nodes: Inline[]): React.ReactNode[] =>
    nodes.map((n, i) => {
      switch (n.t) {
        case 'text':
          return n.v;
        case 'bold':
          return <Text key={i} style={{ fontWeight: '700' }}>{render(n.c)}</Text>;
        case 'italic':
          return <Text key={i} style={{ fontStyle: 'italic' }}>{render(n.c)}</Text>;
        case 'strike':
          return <Text key={i} style={{ textDecorationLine: 'line-through' }}>{render(n.c)}</Text>;
        case 'highlight':
          return <Text key={i} style={{ backgroundColor: theme.highlight }}>{render(n.c)}</Text>;
        case 'code':
          return (
            <Text key={i} style={{ fontFamily: mono, backgroundColor: theme.codeBg, color: theme.danger, fontSize: fontSize * 0.88 }}>
              {n.v}
            </Text>
          );
        case 'link': {
          const pageId = pageIdOf(n.href);
          if (pageId) return <PageLink key={i} pageId={pageId} theme={theme} fontSize={fontSize} />;
          const label = n.c.length ? render(n.c) : n.href;
          const href = safeHref(n.href);
          // Not an openable scheme (javascript:, data:, relative…): plain text, nothing to press.
          if (!href) return <Text key={i}>{label}</Text>;
          return (
            <Text
              key={i}
              accessibilityRole="link"
              style={{ color: theme.accent, textDecorationLine: 'underline' }}
              onPress={() => openUrl(href)}
              {...linkKeyProps(() => openUrl(href))}
            >
              {label}
            </Text>
          );
        }
      }
    });
  return <Text style={style}>{render(parseInline(text))}</Text>;
}
