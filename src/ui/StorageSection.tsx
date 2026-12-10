/**
 * Settings → Danger zone → "Where your notes are stored": the open notebook's storage inside the app. Desktop: the
 * web view's data folder and the database names, with a button to show the folder; web: the browser's storage;
 * phone: the app's SQLite file. Only for developers – nobody needs it to use the app.
 */
import React, { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { currentNotebookId, currentNotebookName, DEVICE_DB, storageNames } from '@/data/notebooks';
import { revealFolder, storageFolder } from '@/lib/notebookWindows';
import { isDesktopApp } from '@/lib/openUrl';
import { Button } from './primitives';
import { useTheme } from './theme';

const IMAGES_DB = 'notit-images';

const revealLabel = () => {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Mac/.test(ua) ? 'Show in Finder' : /Windows/.test(ua) ? 'Show in Explorer' : 'Show in file manager';
};

export function StorageSection() {
  const t = useTheme();
  const names = storageNames(currentNotebookId());
  const [folder, setFolder] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (isDesktopApp) void storageFolder().then(setFolder);
  }, []);
  const mono = { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, Consolas, monospace' }), fontSize: 13, color: t.text } as const;
  const dbs = `${names.notes}, ${names.local} · shared by all notebooks: ${IMAGES_DB} (images), ${DEVICE_DB} (the list of notebooks)`;

  return (
    <View style={{ marginTop: 40, borderWidth: 1, borderColor: t.danger, borderRadius: 10, padding: 14, gap: 6 }}>
      <Text role="heading" aria-level={2} style={{ color: t.danger, fontSize: 18, fontWeight: '600' }}>
        Danger zone
      </Text>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600', marginTop: 4 }}>Where your notes are stored</Text>
      <Text style={{ color: t.muted, fontSize: 13 }}>
        Notebook “{currentNotebookName()}”. Only for developers – changing these files can break your notes.
      </Text>
      {Platform.OS !== 'web' ? (
        <Text style={{ color: t.text, fontSize: 14 }}>
          Inside the app (SQLite: <Text style={mono}>{names.sqliteFile}</Text> · images, shared by all notebooks: the folder{' '}
          <Text style={mono}>{IMAGES_DB}</Text> in the app’s Documents)
        </Text>
      ) : isDesktopApp ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: t.text, fontSize: 14 }}>In the app’s data folder:</Text>
          <Text selectable style={mono} accessibilityLabel="Data folder">
            {folder ?? '…'}
          </Text>
          <Text style={{ color: t.muted, fontSize: 13 }}>
            IndexedDB: <Text style={mono}>{dbs}</Text>
          </Text>
          {!!folder && (
            <View style={{ flexDirection: 'row', marginTop: 4 }}>
              <Button
                label={revealLabel()}
                onPress={() => void revealFolder(folder).then((ok) => setProblem(ok ? '' : 'The folder couldn’t be shown.'))}
              />
            </View>
          )}
          {!!problem && <Text style={{ color: t.danger, fontSize: 13 }}>{problem}</Text>}
        </View>
      ) : (
        <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
          In this browser’s storage (IndexedDB: <Text style={mono}>{dbs}</Text>)
        </Text>
      )}
    </View>
  );
}
