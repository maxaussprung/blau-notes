/**
 * A sync key shown to be saved: the 24 words in a numbered grid (Copy on web and desktop) and the same words as a QR
 * code for another device to scan. QR: `qr` (Paul Miller, MIT; zero dependencies), drawn with react-native-svg.
 */
import { encodeQR } from 'qr';
import React, { useMemo, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { CheckIcon } from './icons';
import { Button } from './primitives';
import { useTheme } from './theme';

/** The QR code of `text`: dark modules on white (also in dark mode – scanners need the contrast), with a quiet zone. */
function QrCode({ text, size }: { text: string; size: number }) {
  const path = useMemo(() => {
    const grid = encodeQR(text, 'raw', { ecc: 'medium' });
    let d = '';
    grid.forEach((row, y) => row.forEach((on, x) => (d += on ? `M${x} ${y}h1v1h-1z` : '')));
    return { d, n: grid.length };
  }, [text]);
  return (
    <View role="img" aria-label="QR code of the sync key" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`}>
        <Rect x={0} y={0} width={path.n} height={path.n} fill="#ffffff" />
        <Path d={path.d} fill="#000000" />
      </Svg>
    </View>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await (globalThis as any).navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** `words`: the 24 words separated by single spaces. `narrow`: the QR code below the words instead of beside them. */
export function SyncKeyCard({ words, narrow }: { words: string; narrow: boolean }) {
  const t = useTheme();
  const list = words.split(' ');
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const columns = narrow ? 2 : 3;
  const rows = Math.ceil(list.length / columns);
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: narrow ? 'column' : 'row', gap: 16, alignItems: narrow ? 'stretch' : 'flex-start' }}>
        <View
          role="list"
          aria-label="Sync key, 24 words"
          style={{
            flex: narrow ? undefined : 1,
            flexDirection: 'row',
            borderWidth: 1,
            borderColor: t.border,
            borderRadius: 10,
            paddingVertical: 8,
            paddingHorizontal: 6,
            backgroundColor: t.bg,
          }}
        >
          {Array.from({ length: columns }, (_, c) => (
            <View key={c} style={{ flex: 1 }}>
              {list.slice(c * rows, (c + 1) * rows).map((w, i) => (
                <View key={i} role="listitem" style={{ flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 6, gap: 6 }}>
                  <Text style={{ color: t.faint, fontSize: 13, width: 20, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
                    {c * rows + i + 1}
                  </Text>
                  <Text selectable style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>
                    {w}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
        <View style={{ alignItems: 'center', gap: 6 }}>
          <View style={{ padding: 6, backgroundColor: '#ffffff', borderRadius: 8, borderWidth: 1, borderColor: t.border }}>
            <QrCode text={words} size={narrow ? 200 : 168} />
          </View>
          <Text style={{ color: t.muted, fontSize: 12 }}>Scan on your other device</Text>
        </View>
      </View>
      {Platform.OS === 'web' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Button label="Copy words" onPress={() => void copyText(words).then((ok) => setCopied(ok ? 'yes' : 'no'))} />
          {copied === 'yes' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <CheckIcon size={14} color={t.muted} />
              <Text aria-live="polite" style={{ color: t.muted, fontSize: 13 }}>
                Copied
              </Text>
            </View>
          )}
          {copied === 'no' && (
            <Text aria-live="polite" style={{ color: t.muted, fontSize: 13 }}>
              Couldn’t copy – select the words instead.
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
