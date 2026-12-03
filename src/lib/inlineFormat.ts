/**
 * Toggling inline formatting on a text selection (pure; tested by scripts/check-markdown.ts).
 * Used by the selection toolbar, the phone toolbar and the ⌘/Ctrl+B · I · E · Shift+X · Shift+H keys.
 *
 * Works on the stored Markdown with the parser's source positions (formatSpans), so it knows when the
 * selection is already bold (also when only part of a bold run is selected, or the markers are
 * selected too). Turning a format off around part of a run splits the run; turning it on merges
 * runs of the same kind it touches and grows over runs the selection cuts through, so markers always nest.
 */
import { type FormatKind, formatSpans, type Span } from './inlineMarkdown.ts';

export type { FormatKind } from './inlineMarkdown.ts';

/** Toolbar order. */
export const FORMAT_KINDS: FormatKind[] = ['bold', 'italic', 'strike', 'code', 'highlight'];

const MARK: Record<Exclude<FormatKind, 'code'>, string> = { bold: '**', italic: '*', strike: '~~', highlight: '==' };

export type TextSelection = { text: string; start: number; end: number };

/** The selection without whitespace at its ends (a double-click may take the space after a word). */
function trimmed(text: string, start: number, end: number): [number, number] {
  let a = Math.max(0, Math.min(start, end, text.length));
  let b = Math.min(text.length, Math.max(start, end));
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  return [a, b];
}

/** The innermost run of `kind` holding the selection [a, b] (its markers may be selected too). */
function covering(spans: Span[], kind: FormatKind, a: number, b: number): Span | undefined {
  let best: Span | undefined;
  for (const s of spans) {
    if (s.kind !== kind || s.open[0] > a || b > s.close[1]) continue;
    const touches = a === b ? a >= s.open[1] && a <= s.close[0] : a < s.close[0] && b > s.open[1];
    if (touches && (!best || s.close[1] - s.open[0] < best.close[1] - best.open[0])) best = s;
  }
  return best;
}

/** Formats that apply to the whole selection (shown as pressed buttons). */
export function activeFormats(text: string, start: number, end: number): FormatKind[] {
  const [a, b] = trimmed(text, start, end);
  const spans = formatSpans(text);
  return FORMAT_KINDS.filter((k) => covering(spans, k, a, b));
}

type Edit = { at: number; del: number; ins: string };

/** Apply edits (non-overlapping) and map the selection: its start stays after text inserted there, its end before. */
function applyEdits(text: string, edits: Edit[], start: number, end: number): TextSelection {
  const es = [...edits].sort((x, y) => x.at - y.at || x.del - y.del);
  let out = '';
  let last = 0;
  for (const e of es) {
    out += text.slice(last, e.at) + e.ins;
    last = e.at + e.del;
  }
  out += text.slice(last);
  const map = (p: number, after: boolean) => {
    let shift = 0;
    for (const e of es) {
      if (e.at + e.del < p || (e.at + e.del === p && (e.del > 0 || after))) shift += e.ins.length - e.del;
      else if (e.at < p) return e.at + shift + (after ? e.ins.length : 0); // p was deleted
    }
    return p + shift;
  };
  const s = map(start, true);
  return { text: out, start: s, end: Math.max(s, map(end, false)) };
}

/** Backticks for inline code around `content`: longer than any run inside, padded when it starts / ends with one. */
function codeFence(content: string): [string, string] {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = content.startsWith('`') || content.endsWith('`') ? ' ' : '';
  return [fence + pad, pad + fence];
}

/**
 * Turn `kind` on or off for text[start..end]. Returns the new text and the selection on the same
 * words (without the markers). Nothing selected: inserts an empty pair with the caret inside.
 */
export function toggleFormat(text: string, start: number, end: number, kind: FormatKind): TextSelection {
  const collapsed = start === end;
  let [a, b] = trimmed(text, start, end);
  if (a === b && !collapsed) return { text, start, end }; // only whitespace selected
  if (collapsed && kind !== 'code') {
    const m = MARK[kind];
    return { text: text.slice(0, a) + m + m + text.slice(a), start: a + m.length, end: a + m.length };
  }
  if (collapsed) return { text: text.slice(0, a) + '``' + text.slice(a), start: a + 1, end: a + 1 };

  const spans = formatSpans(text);
  const cov = covering(spans, kind, a, b);
  if (cov) {
    // Off: drop the run's markers, keeping the format on the parts outside the selection.
    const [i0, i1] = [cov.open[1], cov.close[0]];
    const sa = Math.max(a, i0);
    const sb = Math.min(b, i1);
    const openM = text.slice(cov.open[0], cov.open[1]);
    const closeM = text.slice(cov.close[0], cov.close[1]);
    // Visible text between two positions (not just spaces or other runs' markers, as in `***word***`)?
    const markers = new Set<number>();
    for (const s of spans) for (const [x, y] of [s.open, s.close]) for (let p = x; p < y; p++) markers.add(p);
    const hasText = (x: number, y: number) => {
      for (let p = x; p < y; p++) if (!markers.has(p) && !/\s/.test(text[p])) return true;
      return false;
    };
    const edits: Edit[] = [];
    if (hasText(i0, sa)) edits.push({ at: i0 + text.slice(i0, sa).trimEnd().length, del: 0, ins: closeM });
    else edits.push({ at: cov.open[0], del: openM.length, ins: '' });
    if (hasText(sb, i1)) {
      const right = text.slice(sb, i1);
      edits.push({ at: sb + right.length - right.trimStart().length, del: 0, ins: openM });
    } else edits.push({ at: cov.close[0], del: closeM.length, ins: '' });
    return applyEdits(text, edits, sa, sb);
  }

  // On: grow over runs the selection cuts through (and over code, which can't hold formatting).
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of spans) {
      const [o0, o1] = [s.open[0], s.close[1]];
      let na = a;
      let nb = b;
      if (o0 < a && a < o1 && b > o1) na = o0;
      if (o0 < b && b < o1 && a < o0) nb = o1;
      if (s.kind === 'code' && kind !== 'code' && a < o1 && b > o0) {
        na = Math.min(a, o0);
        nb = Math.max(b, o1);
      }
      if (na !== a || nb !== b) {
        [a, b] = [na, nb];
        changed = true;
      }
    }
  }
  // Runs of the same kind inside merge into the new one.
  const edits: Edit[] = [];
  for (const s of spans) {
    if (s.kind !== kind || s.open[0] < a || s.close[1] > b) continue;
    edits.push({ at: s.open[0], del: s.open[1] - s.open[0], ins: '' }, { at: s.close[0], del: s.close[1] - s.close[0], ins: '' });
  }
  let content = text.slice(a, b);
  if (kind === 'code') {
    const r = applyEdits(text, edits, a, b);
    content = r.text.slice(r.start, r.end);
  }
  const [open, close] = kind === 'code' ? codeFence(content) : [MARK[kind], MARK[kind]];
  edits.push({ at: a, del: 0, ins: open }, { at: b, del: 0, ins: close });
  return applyEdits(text, edits, a, b);
}

/** Keys of the format shortcuts: ⌘ on Apple (Ctrl+B etc. move the caret there), Ctrl elsewhere. */
export function formatForKey(
  e: { key?: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean },
  apple: boolean,
): FormatKind | null {
  if (e.altKey || (apple ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  const key = e.key ?? '';
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : '';
  if (e.shiftKey) return letter === 'x' ? 'strike' : letter === 'h' ? 'highlight' : null;
  return letter === 'b' ? 'bold' : letter === 'i' ? 'italic' : letter === 'e' ? 'code' : null;
}
