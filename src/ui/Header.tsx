import { router } from 'expo-router';
import React, { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useCell } from 'tinybase/ui-react';
import { chrome, dragRegion, isMacDesktopApp, TRAFFIC_LIGHTS_WIDTH, webData } from '@/lib/desktop';
import { IconButton } from './primitives';
import { useShell } from './shell';
import { useTheme } from './theme';

function Crumb({ pageId, last }: { pageId: string; last: boolean }) {
  const t = useTheme();
  const title = (useCell('pages', pageId, 'title') as string | undefined) || 'Untitled';
  return (
    <Text
      numberOfLines={1}
      onPress={last ? undefined : () => router.push(`/page/${pageId}` as any)}
      style={{ color: last ? t.text : t.muted, fontSize: 14, flexShrink: 1, maxWidth: 180 }}
    >
      {title}
    </Text>
  );
}

/** Top bar: menu button on mobile, breadcrumbs or a title, and optional actions on the right. */
export function Header({ path, title, right }: { path?: string[]; title?: string; right?: ReactNode }) {
  const t = useTheme();
  const { isWide, setSidebarOpen } = useShell();
  return (
    <View
      style={{
        height: 46,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        // macOS desktop app without the sidebar: keep clear of the traffic lights.
        paddingLeft: isMacDesktopApp && !isWide ? TRAFFIC_LIGHTS_WIDTH : 10,
        gap: 6,
        borderBottomWidth: isWide ? 0 : 1,
        borderBottomColor: t.border,
      }}
      {...webData(chrome && { ...chrome, ...dragRegion })}
    >
      {!isWide && <IconButton label="☰" size={20} title="Open sidebar" onPress={() => setSidebarOpen(true)} />}
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden' }} {...webData(dragRegion)}>
        {path
          ? path.map((id, i) => (
              <React.Fragment key={id}>
                {i > 0 && <Text style={{ color: t.faint }}>/</Text>}
                <Crumb pageId={id} last={i === path.length - 1} />
              </React.Fragment>
            ))
          : <Text style={{ color: t.text, fontSize: 14, fontWeight: '500' }}>{title}</Text>}
      </View>
      {right}
    </View>
  );
}
