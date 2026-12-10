import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Toggle } from './Toggle';
import { useValue } from 'tinybase/ui-react';
import {
  allowBackupFolder, Backup, backupFolderKind, backupFolderLabel, BackupSummary, backUpNow, chooseBackupFolder,
  autoBackupOn, exportBackup, importBackup, parseBackup, pickBackupText, readPreUpdateCopy,
} from '@/data/backup';
import { DEVICE, deviceStore, LOCAL } from '@/data/local';
import { currentNotebookId, currentNotebookName } from '@/data/notebooks';
import { isNotebookSynced } from '@/data/syncSettings';
import { Button } from './primitives';
import { useTheme } from './theme';

function ago(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

/** What backups protect against, as it is true here. */
const PROTECTS: Record<typeof backupFolderKind, string> = {
  // Phone: the Backups folder lives inside the app, so it goes with the app or the phone.
  fixed:
    'Notes live on this phone. Backups protect them against mistakes, but they are kept inside the app: deleting the app, or losing or resetting the phone, takes them along. Now and then export one to iCloud Drive or another device, or turn on sync.',
  desktop: 'Notes live on this computer. Backups protect them against a lost or broken computer, or mistakes.',
  browser: 'Notes live in this browser. Backups protect them against a lost device, cleared browser data or mistakes.',
  none: 'Notes live in this browser. Backups protect them against a lost device, cleared browser data or mistakes.',
};

export function BackupSection() {
  const t = useTheme();
  const lastAt = Number(useValue('lastBackupAt', DEVICE) ?? 0);
  const lastWhere = String(useValue('lastBackupLocation', DEVICE) ?? '');
  const auto = autoBackupOn(useValue('autoBackup', DEVICE));
  const due = !!useValue('backupDue', DEVICE) && auto;
  useValue('backupDir', DEVICE);
  useValue('backupDirLabel', DEVICE);
  const folder = backupFolderLabel();
  // The copy kept in the app before the last update (no backup folder at the time).
  const copyAt = Number(useValue('preUpdateCopyAt', LOCAL) ?? 0);
  const copyVersion = String(useValue('preUpdateCopyVersion', LOCAL) ?? '');

  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ backup: Backup; summary: BackupSummary } | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (e: any) {
      setMessage({ text: e?.message ?? String(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  const doBackUp = () =>
    run(async () => {
      if (backupFolderKind === 'browser' && !(await allowBackupFolder())) {
        return setMessage({ text: 'The browser did not allow access to the backup folder.', error: true });
      }
      const res = await backUpNow();
      setMessage(res.ok ? { text: `Backed up to ${res.location}.` } : { text: `Backup failed: ${res.reason}.`, error: true });
    });

  const doImportPick = () =>
    run(async () => {
      setPending(null);
      setConfirmReplace(false);
      const text = await pickBackupText();
      if (text === null) return;
      const res = parseBackup(text);
      if (!res.ok) return setMessage({ text: res.error, error: true });
      setPending({ backup: res.backup, summary: res.summary });
    });

  const doRestoreCopy = () =>
    run(async () => {
      setPending(null);
      setConfirmReplace(false);
      const text = await readPreUpdateCopy();
      if (text === null) return setMessage({ text: 'The copy from before the update can’t be found any more.', error: true });
      const res = parseBackup(text);
      if (!res.ok) return setMessage({ text: res.error, error: true });
      setPending({ backup: res.backup, summary: res.summary });
    });

  const doImport = (mode: 'merge' | 'replace') =>
    run(async () => {
      if (!pending) return;
      const r = await importBackup(pending.backup, mode);
      setPending(null);
      setConfirmReplace(false);
      setMessage({
        text:
          mode === 'merge'
            ? `Merged: ${r.added} added, ${r.updated} updated with newer versions. Nothing was removed.`
            : `Replaced all notes with the backup. Your previous notes were saved to ${r.safetyBackup}.`,
      });
    });

  const p = { color: t.muted, fontSize: 14, marginTop: 4 } as const;

  return (
    <View>
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 32 }}>Backups</Text>
      <Text style={p}>
        {PROTECTS[backupFolderKind]} Automatic backups and “Back up now” save every notebook, one file each; Export and Import are for this
        notebook, “{currentNotebookName()}”.
      </Text>

      <Text style={{ color: t.text, fontSize: 14, marginTop: 12 }}>
        {lastAt ? `Last backup: ${ago(lastAt)} (${new Date(lastAt).toLocaleString()})` : 'No backup yet.'}
      </Text>
      {!!lastAt && !!lastWhere && <Text style={{ color: t.muted, fontSize: 12 }}>{lastWhere}</Text>}
      {due && (
        <Text style={{ color: t.danger, fontSize: 13, marginTop: 6 }}>
          {backupFolderKind === 'browser' && folder
            ? 'Today’s backup is waiting: the browser needs your OK to write to the backup folder.'
            : backupFolderKind === 'none'
              ? 'Today’s backup is due. This browser can’t write to folders – use “Export backup”.'
              : 'Today’s backup is due – choose a backup folder.'}
        </Text>
      )}

      {backupFolderKind !== 'none' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}>
          <Toggle
            value={auto}
            onValueChange={(v) => {
              deviceStore.setValue('autoBackup', v);
              if (!v) deviceStore.setValue('backupDue', false);
            }}
            accessibilityLabel="Daily automatic backup"
            label={<Text style={{ color: t.text, fontSize: 14, flexShrink: 1 }}>Back up automatically every morning (keeps all backups)</Text>}
          />
        </View>
      )}

      {/* Desktop / Chromium: switch daily backups on first, then choose where they go. */}
      {(auto || backupFolderKind === 'fixed' || backupFolderKind === 'none') && <View style={{ marginTop: 10 }}>
        <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>Backup folder</Text>
        {backupFolderKind === 'fixed' && <Text style={{ color: t.text, fontSize: 14 }}>{folder}</Text>}
        {(backupFolderKind === 'desktop' || backupFolderKind === 'browser') && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <Text style={{ color: folder ? t.text : t.muted, fontSize: 14, flexShrink: 1 }}>{folder || 'No folder chosen'}</Text>
            <Button
              label={folder ? 'Change…' : 'Choose folder…'}
              onPress={() =>
                run(async () => {
                  const f = await chooseBackupFolder();
                  if (f) {
                    const res = await backUpNow();
                    setMessage(res.ok ? { text: `Backup folder set. First backup written to ${res.location}.` } : { text: res.reason, error: true });
                  }
                })
              }
            />
          </View>
        )}
        {backupFolderKind === 'none' && (
          <Text style={{ color: t.muted, fontSize: 13 }}>
            This browser can’t write to a folder. Use “Export backup” regularly – or the desktop app, Chrome or Edge for
            automatic backups.
          </Text>
        )}
      </View>}

      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        {backupFolderKind !== 'none' && (backupFolderKind === 'fixed' || !!folder) && (
          <Button label={busy ? 'Working…' : 'Back up now'} kind="primary" onPress={doBackUp} />
        )}
        <Button label="Export backup…" onPress={() => run(async () => {
          const res = await exportBackup();
          if (res.ok) setMessage({ text: `Backup exported${res.location ? ` (${res.location})` : ''}.` });
        })} />
        <Button label="Import backup…" onPress={doImportPick} />
      </View>

      {!!copyAt && (
        <View style={{ marginTop: 14, gap: 6 }}>
          <Text style={{ color: t.muted, fontSize: 13 }}>
            Before version {copyVersion} first started, the app kept a copy of your notes ({new Date(copyAt).toLocaleString()}).
          </Text>
          <View style={{ flexDirection: 'row' }}>
            <Button label="Restore the copy from before the update…" onPress={doRestoreCopy} />
          </View>
        </View>
      )}

      {pending && (
        <View style={{ marginTop: 14, borderWidth: 1, borderColor: t.border, borderRadius: 8, padding: 12, gap: 6 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>
            Backup from {new Date(pending.summary.createdAt).toLocaleString()}
          </Text>
          <Text style={{ color: t.muted, fontSize: 13 }}>
            Spaces: {pending.summary.spaces.join(', ') || '–'}
            {'\n'}
            {pending.summary.pages} pages · {pending.summary.blocks} blocks
            {pending.summary.feedback ? ` · ${pending.summary.feedback} saved feedback items` : ''}
            {pending.summary.images ? ` · ${pending.summary.images} images` : ''}
            {pending.summary.skipped ? `\n${pending.summary.skipped} damaged entries will be left out.` : ''}
          </Text>
          {!confirmReplace ? (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <Button label="Merge into my notes" kind="primary" onPress={() => doImport('merge')} />
              <Button label="Replace all notes…" kind="danger" onPress={() => setConfirmReplace(true)} />
              <Button label="Cancel" onPress={() => setPending(null)} />
            </View>
          ) : (
            <View style={{ gap: 8, marginTop: 4 }}>
              <Text style={{ color: t.danger, fontSize: 13 }}>
                This replaces ALL notes in this notebook{isNotebookSynced(currentNotebookId()) ? ' and on your synced devices' : ''}{' '}
                with the backup. Your current notes are saved as a backup first.
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Replace all notes" kind="danger" onPress={() => doImport('replace')} />
                <Button label="Cancel" onPress={() => setConfirmReplace(false)} />
              </View>
            </View>
          )}
          <Text style={{ color: t.muted, fontSize: 12 }}>
            Merge adds everything that’s missing and keeps the newer version of anything that exists in both – it never removes notes.
          </Text>
        </View>
      )}

      {message && (
        <Text style={{ color: message.error ? t.danger : t.accent, fontSize: 13, marginTop: 10 }}>{message.text}</Text>
      )}
    </View>
  );
}
