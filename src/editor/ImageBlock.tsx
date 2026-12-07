import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Platform, Pressable, Text, View } from 'react-native';
import { updateBlock } from '@/data/model';
import { webData } from '@/lib/desktop';
import { useImageSource } from '@/lib/images';
import { useTheme } from '@/ui/theme';
import { mouseReleased, moveMayClaim } from './mouseButtons';

const MIN = 80;

/**
 * Image with a drag handle on its right edge. Width is stored as a fraction of
 * the content width so it looks the same on phone and desktop.
 */
export function ImageBlock({
  id,
  src,
  widthFraction,
  aspect,
  containerWidth,
  onLongPress,
  keyProps,
}: {
  id: string;
  src: string;
  widthFraction: number;
  aspect: number;
  containerWidth: number;
  onLongPress: () => void;
  /** Keyboard handlers for the focusable image (Enter selects it; selected: Alt+←/→ resizes). */
  keyProps?: object;
}) {
  const t = useTheme();
  const source = useImageSource(src);
  const [hover, setHover] = useState(false);
  const [dragW, setDragW] = useState<number | null>(null);
  const live = useRef(0);
  const start = useRef(0);
  // The press ended without the responder system noticing (mouse button already up).
  const ended = useRef(false);
  const handleRef = useRef<any>(null);
  const cw = Math.max(containerWidth, MIN);
  const width = dragW ?? Math.max(MIN, Math.min(cw, widthFraction * cw));
  // After every render the shown width is the live one (the gesture handlers below read it).
  useLayoutEffect(() => {
    live.current = width;
  });

  const cwRef = useRef(cw);
  useEffect(() => {
    cwRef.current = cw;
  }, [cw]);

  const pan = useMemo(() => {
    const commit = () => {
      updateBlock(id, { imageWidth: Math.round((live.current / cwRef.current) * 1000) / 1000 });
      setDragW(null);
    };
    // eslint-disable-next-line react-hooks/refs -- create() only stores these callbacks; the refs are read later, in gesture events, never during render
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Only a press that started on the handle resizes: hovering with no button held, or a
      // marquee / text selection passing over it with the button held, never does.
      onMoveShouldSetPanResponder: () => moveMayClaim(handleRef.current),
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: () => {
        ended.current = false;
        start.current = live.current;
        setDragW(live.current);
      },
      onPanResponderMove: (_, g) => {
        if (ended.current) return;
        if (mouseReleased()) {
          // The mouseup was missed: keep the width where the button was let go.
          ended.current = true;
          return commit();
        }
        const w = Math.max(MIN, Math.min(cwRef.current, start.current + g.dx));
        live.current = w;
        setDragW(w);
      },
      onPanResponderRelease: () => {
        if (!ended.current) commit();
      },
      onPanResponderTerminate: () => setDragW(null),
    });
  }, [id]);

  const showHandle = Platform.OS !== 'web' || hover || dragW !== null;

  return (
    <Pressable
      onLongPress={onLongPress}
      accessibilityRole="image"
      accessibilityLabel={`Image, ${Math.round(widthFraction * 100)}% wide`}
      {...keyProps}
      {...webData({ imageblock: id })}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={{ width, paddingVertical: 4 }}
    >
      {source && 'uri' in source ? (
        <Image
          source={{ uri: source.uri }}
          style={{ width: '100%', aspectRatio: aspect || 1.5, borderRadius: 4, backgroundColor: t.codeBg }}
          resizeMode="cover"
        />
      ) : (
        // Not on this device yet (its file comes with sync), or still being looked up: a calm box of the same size.
        <View
          testID="image-placeholder"
          style={{ width: '100%', aspectRatio: aspect || 1.5, borderRadius: 4, backgroundColor: t.codeBg, alignItems: 'center', justifyContent: 'center', padding: 12 }}
        >
          {source && <Text style={{ color: t.muted, fontSize: 14, textAlign: 'center' }}>Image not on this device yet</Text>}
        </View>
      )}
      {showHandle && (
        <View
          ref={handleRef}
          {...pan.panHandlers}
          style={[
            {
              position: 'absolute',
              right: -6,
              top: 0,
              bottom: 0,
              width: 18,
              alignItems: 'center',
              justifyContent: 'center',
            },
            Platform.OS === 'web' ? ({ cursor: 'ew-resize', userSelect: 'none', touchAction: 'none' } as any) : null,
          ]}
        >
          <View
            style={{
              width: 6,
              height: 44,
              borderRadius: 3,
              backgroundColor: 'rgba(255,255,255,0.95)',
              borderWidth: 1,
              borderColor: 'rgba(0,0,0,0.25)',
            }}
          />
        </View>
      )}
    </Pressable>
  );
}
