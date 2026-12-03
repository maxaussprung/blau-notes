import { Link } from 'expo-router';
import React, { ReactNode } from 'react';
import { Keyboard, Platform, Text, View } from 'react-native';
import { useCell } from 'tinybase/ui-react';
import { chrome, dragRegion, isMacDesktopApp, TRAFFIC_LIGHTS_WIDTH, webData } from '@/lib/desktop';
import { MenuIcon } from './icons';
import { IconButton } from './primitives';
import { useShell } from './shell';
import { useTheme } from './theme';

function Crumb({ pageId, last }: { pageId: string; last: boolean }) {
  const t = useTheme();
  const title = (useCell('pages', pageId, 'title') as string | undefined) || 'Untitled';
  const style = { color: last ? t.text : t.muted, fontSize: 14, flexShrink: 1, maxWidth: 180 };
  // The open page is plain text; its ancestors are real links (focusable, Enter opens them).
  if (last) {
    return (
      <Text numberOfLines={1} aria-current="page" style={style}>
        {title}
      </Text>
    );
  }
  return (
    <Link push href={`/page/${pageId}` as any} numberOfLines={1} style={style}>
      {title}
    </Link>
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
      {!isWide && (
        <IconButton
          icon={<MenuIcon size={20} color={t.muted} />}
          title="Open sidebar"
          onPress={() => {
            // Phone: the keyboard would cover the lower half of the drawer.
            if (Platform.OS !== 'web') Keyboard.dismiss();
            setSidebarOpen(true);
          }}
        />
      )}
      <View
        role={path ? 'navigation' : undefined}
        aria-label={path ? 'Breadcrumb' : undefined}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden' }}
        {...webData(dragRegion)}
      >
        {path
          ? path.map((id, i) => (
              <React.Fragment key={id}>
                {i > 0 && <Text aria-hidden style={{ color: t.faint }}>/</Text>}
                <Crumb pageId={id} last={i === path.length - 1} />
              </React.Fragment>
            ))
          : <Text style={{ color: t.text, fontSize: 14, fontWeight: '500' }}>{title}</Text>}
      </View>
      {right}
    </View>
  );
}
