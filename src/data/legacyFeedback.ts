/**
 * Older versions kept feedback in the app (the `feedback` table). Feedback now goes to GitHub
 * Issues; rows that are still around are shown once on the Feedback screen so they can be sent
 * to GitHub or removed. The table stays in backups and sync until it is empty.
 */
import type { IssueDraft, IssueKind } from '@/lib/issues';
import { store } from './store';

export const LEGACY_FEEDBACK = 'feedback';

export type LegacyFeedback = { title?: string; body?: string; kind?: string; createdAt?: number };

const KIND: Record<string, IssueKind> = { bug: 'bug', feature: 'feature', layout: 'feature', idea: 'feature' };

export function legacyToDraft(f: LegacyFeedback): IssueDraft {
  const body = String(f.body ?? '').trim();
  return {
    kind: KIND[String(f.kind)] ?? 'feature',
    title: String(f.title ?? '').trim() || body.split('\n')[0].slice(0, 80) || 'Feedback',
    description: body,
  };
}

/** Removing an old feedback item is fine – it isn't a note, so it skips the Trash. */
export function removeLegacyFeedback(id: string) {
  store.delRow(LEGACY_FEEDBACK, id);
}
