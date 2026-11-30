import React from 'react';
import { Text, TextStyle } from 'react-native';
import { openUrl } from './openUrl';
import { mono, Theme } from '@/ui/theme';

type Token =
  | { t: 'text'; v: string }
  | { t: 'bold' | 'italic' | 'code' | 'strike'; v: string }
  | { t: 'link'; v: string; href: string };

const RE =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g;

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of src.matchAll(RE)) {
    const s = m[0];
    const i = m.index ?? 0;
    if (i > last) out.push({ t: 'text', v: src.slice(last, i) });
    if (s.startsWith('**') || s.startsWith('__')) out.push({ t: 'bold', v: s.slice(2, -2) });
    else if (s.startsWith('`')) out.push({ t: 'code', v: s.slice(1, -1) });
    else if (s.startsWith('~~')) out.push({ t: 'strike', v: s.slice(2, -2) });
    else if (s.startsWith('[')) {
      const mm = s.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      out.push({ t: 'link', v: mm[1], href: mm[2] });
    } else out.push({ t: 'italic', v: s.slice(1, -1) });
    last = i + s.length;
  }
  if (last < src.length) out.push({ t: 'text', v: src.slice(last) });
  return out;
}

/** Renders inline markdown (bold, italic, code, strike, links) as nested <Text>. */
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
          case 'link':
            return (
              <Text
                key={i}
                style={{ color: theme.accent, textDecorationLine: 'underline' }}
                onPress={() => openUrl(tok.href)}
              >
                {tok.v}
              </Text>
            );
          default:
            return tok.v;
        }
      })}
    </Text>
  );
}
