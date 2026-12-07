/**
 * The rows of the link dropdowns (`[[` / `@` while typing, ⌘/Ctrl+K) and of Move to… (tested by scripts/check-data.ts).
 * Linking only ever points at pages that exist – no row creates a page; Move to… adds its own "New sub-page here".
 */
import { pageHref, searchPages } from '@/data/model';
import { asLooseUrl } from './links';

export type LinkOption =
  | { kind: 'url'; href: string }
  | { kind: 'page'; id: string; title: string; path: string[]; spaceId: string }
  /** Move to…'s "New sub-page here" row (its own `label` and `hint`). */
  | { kind: 'new'; label: string; hint: string };

/** Options for a query: a URL (with `url`: ⌘K), then the matching existing pages. */
export function linkOptions(query: string, opts: { url?: boolean } = {}): LinkOption[] {
  const href = opts.url ? asLooseUrl(query) : null;
  const out: LinkOption[] = href ? [{ kind: 'url', href }] : [];
  for (const p of searchPages(query, href ? 3 : 8)) out.push({ kind: 'page', ...p });
  return out;
}

/** The link a chosen option makes (none for a row that doesn't link). */
export function optionHref(o: LinkOption): { href: string; label: string } | null {
  if (o.kind === 'url') return { href: o.href, label: o.href };
  if (o.kind === 'page') return { href: pageHref(o.id), label: o.title };
  return null;
}
