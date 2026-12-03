// Backup files: zip packing/unpacking (src/lib/backupZip.ts) and auto-backup pruning (src/lib/backupNames.ts).
import { strToU8, unzipSync, zipSync } from 'fflate';
import { BACKUP_ENTRY_NAME, readBackupFile, zipBackup } from '../src/lib/backupZip.ts';
import { autoBackupsToPrune, isAutoBackupName } from '../src/lib/backupNames.ts';
let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};
const errorOf = (fn: () => unknown) => {
  try { fn(); return null; } catch (e: any) { return String(e?.message ?? e); }
};

// A realistic backup: a few spaces, pages and a few thousand blocks of everyday text (umlauts, emoji, todos, links).
function sampleBackup() {
  const words = 'Einkaufen Milch Brot Termin Zahnarzt meeting notes project idea call back review draft Blaumeise garden ☕ 🐦 über Größe naïve'.split(' ');
  const t0 = 1764700000000;
  const tables: Record<string, Record<string, Record<string, string | number | boolean>>> = { spaces: {}, pages: {}, blocks: {}, tableRows: {}, tableCols: {}, tableCells: {}, feedback: {} };
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  const id = () => Math.abs(seed = (seed * 48271) % 2147483647).toString(36).padStart(8, 'x');
  for (let s = 0; s < 3; s++) {
    const sid = id(), root = id();
    tables.spaces[sid] = { rootPageId: root, order: s, trashedAt: 0, createdAt: t0, updatedAt: t0 };
    tables.pages[root] = { spaceId: sid, parentBlockId: '', title: `Space ${s}`, createdAt: t0, updatedAt: t0 };
    for (let p = 0; p < 20; p++) {
      const pid = id(), owner = id();
      tables.blocks[owner] = { pageId: root, type: 'page', text: '', childPageId: pid, order: p, indent: 0, createdAt: t0, updatedAt: t0 };
      tables.pages[pid] = { spaceId: sid, parentBlockId: owner, title: `Page ${p}`, createdAt: t0, updatedAt: t0 + p };
      for (let b = 0; b < 60; b++) {
        const text = Array.from({ length: 4 + rnd(14) }, () => words[rnd(words.length)]).join(' ');
        tables.blocks[id()] = {
          pageId: pid, type: ['text', 'todo', 'bullet', 'h2'][rnd(4)], text, order: b, indent: rnd(3),
          checked: rnd(2) === 1, due: '', createdAt: t0 + b * 1000, updatedAt: t0 + b * 1000 + rnd(99999),
        };
      }
    }
  }
  return { app: 'simple-notes', format: 1, createdAt: new Date(t0).toISOString(), tables };
}

// round trip
const json = JSON.stringify(sampleBackup());
const zip = zipBackup(json);
eq('zip starts with PK\\x03\\x04', Array.from(zip.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
eq('zip has exactly one entry, blau-notes-backup.json', Object.keys(unzipSync(zip)), [BACKUP_ENTRY_NAME]);
eq('round trip gives the same JSON', readBackupFile(zip) === json, true);
const pretty = JSON.stringify({ app: 'blau-notes', note: 'Grüße 🐦 – “quotes”' }, null, 1);
eq('round trip keeps non-ASCII text', readBackupFile(zipBackup(pretty)), pretty);

// old plain-JSON backups
eq('plain JSON bytes accepted', readBackupFile(strToU8(json)) === json, true);
eq('plain JSON with BOM and leading whitespace accepted', readBackupFile(strToU8('﻿\n  {"app":"simple-notes"}')), '\n  {"app":"simple-notes"}');

// zips made elsewhere (e.g. "Compress" in Finder: folder + __MACOSX metadata)
const finderZip = zipSync({ 'Backup/': new Uint8Array(), [`Backup/${BACKUP_ENTRY_NAME}`]: strToU8(json), [`__MACOSX/Backup/._${BACKUP_ENTRY_NAME}`]: new Uint8Array([0, 5, 22, 7]) });
eq('backup inside a folder in the zip is found', readBackupFile(finderZip) === json, true);
eq('a re-zipped file with another .json name is accepted', readBackupFile(zipSync({ 'blau-notes-auto-2026-01-01-120000.json': strToU8(json) })) === json, true);

// rejected
eq('zip without a .json entry rejected', errorOf(() => readBackupFile(zipSync({ 'photo.jpg': new Uint8Array([1, 2, 3]), 'readme.txt': strToU8('hi') }))), 'This zip file doesn’t contain a Blau Notes backup.');
eq('damaged zip rejected', errorOf(() => readBackupFile(zip.slice(0, 40))), 'This zip file is damaged and can’t be opened.');
const notBackup = 'This is not a Blau Notes backup. Choose a backup file ending in .zip (or .json for older backups).';
eq('random bytes rejected', errorOf(() => readBackupFile(new Uint8Array(Array.from({ length: 500 }, (_, i) => (i * 37 + 11) % 256)))), notBackup);
eq('a PDF rejected', errorOf(() => readBackupFile(strToU8('%PDF-1.7\n...'))), notBackup);
eq('an empty file rejected', errorOf(() => readBackupFile(new Uint8Array())), notBackup);

// size
const ratio = zip.length / strToU8(json).length;
console.log(`  realistic backup: ${(strToU8(json).length / 1024).toFixed(0)} KB JSON → ${(zip.length / 1024).toFixed(0)} KB zip (${Math.round((1 - ratio) * 100)}% smaller)`);
eq('zip is much smaller than the JSON (< 40%)', ratio < 0.4, true);
const prettyFull = JSON.stringify(sampleBackup(), null, 1);
const prettyRatio = zipBackup(prettyFull).length / strToU8(prettyFull).length;
console.log(`  exported (indented) backup: ${(strToU8(prettyFull).length / 1024).toFixed(0)} KB JSON → ${(zipBackup(prettyFull).length / 1024).toFixed(0)} KB zip (${Math.round((1 - prettyRatio) * 100)}% smaller)`);
eq('indented export zip is much smaller too (< 30%)', prettyRatio < 0.3, true);

// auto-backup names and pruning
eq('auto backup names', ['blau-notes-auto-2026-12-03-101500.zip', 'blau-notes-auto-2026-12-03-101500.json', 'simple-notes-auto-2025-01-01-000000.json', 'blau-notes-manual-2026-12-03-101500.zip', 'blau-notes-auto-notes.txt', 'blau-notes-before-import-2026-12-03-101500.zip', 'my-notes.zip'].map(isAutoBackupName), [true, true, true, false, false, false, false]);
eq('pruning keeps the newest across .json and .zip and old names; other files untouched', autoBackupsToPrune([
  'blau-notes-auto-2026-12-01-080000.json',
  'blau-notes-auto-2026-12-03-080000.zip',
  'simple-notes-auto-2025-06-01-080000.json',
  'blau-notes-auto-2026-12-02-080000.zip',
  'blau-notes-manual-2020-01-01-000000.zip',
  'blau-notes-before-import-2020-01-01-000000.zip',
  'holiday.zip',
  'blau-notes-auto-2026-11-30-080000.json',
], 2), ['blau-notes-auto-2026-12-01-080000.json', 'blau-notes-auto-2026-11-30-080000.json', 'simple-notes-auto-2025-06-01-080000.json']);
eq('pruning with room to spare deletes nothing', autoBackupsToPrune(['blau-notes-auto-2026-12-01-080000.json', 'x.zip'], 30), []);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
