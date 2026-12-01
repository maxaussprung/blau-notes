import { router } from 'expo-router';
import React, { useCallback, useSyncExternalStore } from 'react';
import { Text, TextStyle } from 'react-native';
import { pageLinkState } from '@/data/model';
import { store } from '@/data/store';
import { openUrl } from './openUrl';
import { pageIdOf, tokenize } from './links';
import { mono, Theme } from '@/ui/theme';

export { tokenize } from './links';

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

/** `[Title](page:id)`: the target's current title with a page mark; muted + struck through when trashed. */
function PageLink({ pageId, theme }: { pageId: string; theme: Theme }) {
  const [state, ...rest] = usePageLink(pageId).split('\n');
  const title = rest.join('\n') || 'Untitled';
  if (state === 'missing') {
    return <Text style={{ color: theme.faint, fontStyle: 'italic' }}>Deleted page</Text>;
  }
  const trashed = state === 'trashed';
  return (
    <Text
      accessibilityRole="link"
      onPress={() => router.push(`/page/${pageId}` as any)}
      style={{
        color: trashed ? theme.muted : theme.text,
        fontWeight: '500',
        textDecorationLine: trashed ? 'line-through' : 'underline',
        textDecorationColor: theme.border,
      } as TextStyle}
    >
      <Text style={{ fontSize: 13, textDecorationLine: 'none' }}>{'📄 '}</Text>
      {title}
    </Text>
  );
}

/** Renders inline markdown (bold, italic, code, strike, links, page links, bare URLs) as nested <Text>. */
export function InlineMarkdown({ text, theme, style }: { text: string; theme: Theme; style?: TextStyle }) {
  const tokens = tokenize(text);
  return (
    <Text style={style}>
      {tokens.map((tok, i) => {
        switch (tok.t) {
          case 'bold':
            return <Text key={i} style={{ fontWeight: '700' }}>{tok.v}</Text>;
          case 'italic':
            return <Text key={i} style={{ fontStyle: 'italic' }}>{tok.v}</Text>;
          case 'strike':
            return <Text key={i} style={{ textDecorationLine: 'line-through' }}>{tok.v}</Text>;
          case 'code':
            return (
              <Text key={i} style={{ fontFamily: mono, backgroundColor: theme.codeBg, color: theme.danger, fontSize: (style?.fontSize ?? 16) * 0.88 }}>
                {tok.v}
              </Text>
            );
          case 'link': {
            const pageId = pageIdOf(tok.href);
            if (pageId) return <PageLink key={i} pageId={pageId} theme={theme} />;
            return (
              <Text
                key={i}
                accessibilityRole="link"
                style={{ color: theme.accent, textDecorationLine: 'underline' }}
                onPress={() => openUrl(tok.href)}
              >
                {tok.v}
              </Text>
            );
          }
          default:
            return tok.v;
        }
      })}
    </Text>
  );
}
