import { router } from 'expo-router';
import React, { useCallback, useSyncExternalStore } from 'react';
import { PixelRatio, Platform, Text, TextStyle, useWindowDimensions, View } from 'react-native';
import { pageLinkState } from '@/data/model';
import { store } from '@/data/store';
import { openUrl } from './openUrl';
import { type Inline, pageIdOf, parseInline, safeHref } from './links';
import { PageIcon } from '@/ui/icons';
import { pageLinkColors, usePageSpaceTextColor } from '@/ui/spaceColors';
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

/** Cap height per point of font size: SF Pro (iOS, and the web's system-ui on Apple), Roboto (Android). */
const CAP = Platform.OS === 'android' ? 0.711 : 0.705;

/**
 * How far (pt, down) to move an inline box of height `box` so its centre is the middle of a capital letter, in
 * text of `size` pt (already × the system text size) with `lineHeight` (the same; none: the font's own).
 *
 * Web and Android stand an inline box on the baseline (Android: `TextLayoutManager` puts its top at
 * `getLineBaseline() - height`), so it goes down by (box − cap height) / 2.
 *
 * iOS (Fabric, `RCTTextLayoutManager`): the view's top is `lineFragmentBottom − box + font.descender`, where the
 * attachment character carries no font of its own – the measured constant, 2.76 pt at every text size, is the
 * descender of TextKit's default font, Helvetica 12. The line fragment's bottom is below the baseline by the
 * text's descender (0.241 em) plus half the extra line height that React Native moves the glyphs up by
 * ((lineHeight − 1.193 em) / 2, SF Pro's line height being 1.193 em). So the box's bottom hangs
 * `0.241·size + max(0, (lineHeight − 1.193·size) / 2) − 2.76` below the baseline, and goes up by that much more.
 *
 * Checked on the iOS 26 simulator by measuring screenshots (box vs. the ink of an "H") for 14 text styles from
 * 11 to 40 pt, with and without lineHeight, at the system text sizes extra small, large (default), XXXL and
 * the largest accessibility size (9–57 pt effective): the model is within 0.35 pt (one screen pixel) everywhere.
 * Web (Chromium, system-ui on macOS): within 0.2 pt for the same styles. Android: from the source, not measured.
 */
function inlineBoxDrop(size: number, lineHeight: number | undefined, box: number): number {
  const centre = (box - CAP * size) / 2;
  if (Platform.OS !== 'ios') return centre;
  const half = lineHeight ? Math.max(0, (lineHeight - 1.193 * size) / 2) : 0;
  return centre - (0.241 * size + half - 2.76);
}

/**
 * `[Title](page:id)`: the target's current title with a page mark, in the colour of the space the page lives in
 * (text, underline, mark – follows moves and colour changes); muted + struck through when trashed.
 * The mark is a drawn icon in an inline box that scales with the text (`size`), moved (`inlineBoxDrop`) so
 * that its centre is the middle of a capital letter at any text size.
 */
function PageLink({ pageId, theme, fontSize, lineHeight }: { pageId: string; theme: Theme; fontSize: number; lineHeight?: number }) {
  const [state, ...rest] = usePageLink(pageId).split('\n');
  const { fontScale } = useWindowDimensions();
  const spaceText = usePageSpaceTextColor(pageId);
  const title = rest.join('\n') || 'Untitled';
  if (state === 'missing') {
    return <Text style={{ color: theme.faint, fontStyle: 'italic' }}>Deleted page</Text>;
  }
  const trashed = state === 'trashed';
  const colors = pageLinkColors(trashed ? 'trashed' : 'live', spaceText, theme);
  const open = () => router.push(`/page/${pageId}` as any);
  const web = Platform.OS === 'web';
  const scale = web ? 1 : fontScale; // native text (and its line height) follows the system text size
  const size = fontSize * scale;
  const icon = Math.round(size * 0.95);
  const inset = icon * 0.15; // the sheet is narrower than the icon's box
  const gap = Math.round(size * 0.22);
  const drop = PixelRatio.roundToNearestPixel(inlineBoxDrop(size, lineHeight && lineHeight * scale, icon));
  const first = /^\s*\S*/.exec(title)![0];
  return (
    <Text
      accessibilityRole="link"
      onPress={open}
      {...linkKeyProps(open)}
      style={{
        color: colors.text,
        fontWeight: '500',
        // The space's colour says where the page lives (also for pages in this space): a readable text variant,
        // the underline lighter. (A sub-page block in the tree is the page itself, drawn neutral; this is only a
        // reference to it.)
        textDecorationLine: trashed ? 'line-through' : 'underline',
        textDecorationColor: colors.underline,
        ...(Platform.OS === 'web' ? ({ textUnderlineOffset: '3px', textDecorationThickness: '1.5px' } as object) : null),
      } as TextStyle}
    >
      {/* The mark never ends a line on its own: it is tied to the title's first word. */}
      <Text style={NO_BREAK}>
        <View style={{ width: icon - 2 * inset + gap, height: icon, transform: [{ translateY: drop }] }}>
          <View style={{ marginLeft: -inset }}>
            <PageIcon size={icon} color={colors.icon} />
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
  const lineHeight = style?.lineHeight;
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
          if (pageId) return <PageLink key={i} pageId={pageId} theme={theme} fontSize={fontSize} lineHeight={lineHeight} />;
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
