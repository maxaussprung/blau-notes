/**
 * Feedback goes straight to GitHub Issues: we only build a prefilled "new issue" link for one of
 * the issue forms in .github/ISSUE_TEMPLATE/ and open it. Nothing is stored in the app.
 *
 * The form's labels come from the template (they apply even for users without triage rights);
 * the URL only carries the template, the title and the form's field ids.
 */
import { REPO_URL } from '@/config';

export type IssueKind = 'bug' | 'feature' | 'accessibility' | 'question' | 'documentation';

/**
 * One per GitHub label an issue form applies – name, colour and description exactly as on
 * github.com/maxaussprung/simple-notes/labels, so the app and GitHub use the same tags.
 * Maintainer-only labels (duplicate, invalid, wontfix, good first issue, help wanted) aren't offered.
 */
export const ISSUE_KINDS: { kind: IssueKind; label: string; color: string; description: string; template: string }[] = [
  { kind: 'bug', label: 'bug', color: '#d73a4a', description: 'Something isn’t working', template: 'bug.yml' },
  { kind: 'feature', label: 'enhancement', color: '#a2eeef', description: 'New feature or request', template: 'feature.yml' },
  { kind: 'accessibility', label: 'accessibility', color: '#f143ab', description: 'Barrier affecting people with disabilities', template: 'accessibility.yml' },
  { kind: 'question', label: 'question', color: '#d876e3', description: 'Further information is requested', template: 'question.yml' },
  { kind: 'documentation', label: 'documentation', color: '#0075ca', description: 'Improvements or additions to documentation', template: 'documentation.yml' },
];

/** `appInfo`: the Markdown from src/lib/appInfo.ts, shown to the person before it is sent. */
export type IssueDraft = { kind: IssueKind; title: string; description: string; appInfo?: string };

export const OPEN_ISSUES_URL = `${REPO_URL}/issues`;

// GitHub answers very long links with "414 URI Too Long"; stay well below that.
const MAX_URL = 7500;
const CUT_NOTE = '\n\n(Shortened to fit the link – please add the rest here.)';

function build(d: IssueDraft, description: string) {
  const template = ISSUE_KINDS.find((k) => k.kind === d.kind)?.template ?? 'feature.yml';
  const q = new URLSearchParams({ template, title: d.title.trim() });
  if (description) q.set('description', description);
  if (d.appInfo) q.set('app-info', d.appInfo);
  return `${REPO_URL}/issues/new?${q.toString()}`;
}

/** The prefilled new-issue link; a long description is cut (with a note) to keep the link valid. */
export function issueUrl(d: IssueDraft): { url: string; shortened: boolean } {
  const full = d.description.trim();
  let url = build(d, full);
  if (url.length <= MAX_URL) return { url, shortened: false };
  let lo = 0;
  let hi = full.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (build(d, full.slice(0, mid).trimEnd() + CUT_NOTE).length <= MAX_URL) lo = mid;
    else hi = mid - 1;
  }
  url = build(d, full.slice(0, lo).trimEnd() + CUT_NOTE);
  return { url, shortened: true };
}
