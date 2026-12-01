import { Dimensions, Platform } from 'react-native';
import { newId } from '@/lib/id';
import { REPO_URL } from '@/config';
import { store } from './store';

export type FeedbackKind = 'feature' | 'layout' | 'bug' | 'idea';
export type FeedbackStatus = 'open' | 'handed-off' | 'done';

export type Feedback = {
  title: string;
  body: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  context: string; // JSON of FeedbackContext
  issueUrl?: string; // linked GitHub issue
  createdAt: number;
  updatedAt: number;
};

export type FeedbackContext = {
  /** Which screen, e.g. "page editor" – never page titles or ids (issues are public). */
  screen?: string;
  /** Legacy fields from older captures; stripped from anything that leaves the app. */
  route?: string;
  pageTitle?: string;
  platform: string;
  window: string;
  time: string;
};

export const KIND_LABEL: Record<FeedbackKind, string> = {
  feature: '✨ Feature',
  layout: '📐 Layout',
  bug: '🐞 Bug',
  idea: '💡 Idea',
};
export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  open: 'Open',
  'handed-off': 'Handed off',
  done: 'Done',
};

/** Route → a generic screen name. Deliberately drops ids and titles. */
export function screenName(route: string): string {
  if (route.startsWith('/page/')) return 'page editor';
  const known: Record<string, string> = { '/todos': 'to-dos', '/trash': 'trash', '/feedback': 'feedback', '/settings': 'settings' };
  return known[route.split('?')[0]] ?? 'app';
}

export function captureContext(route: string): FeedbackContext {
  const { width, height } = Dimensions.get('window');
  return {
    screen: screenName(route),
    platform: `${Platform.OS} ${String(Platform.Version ?? '')}`.trim(),
    window: `${Math.round(width)}×${Math.round(height)}`,
    time: new Date().toISOString(),
  };
}

export function addFeedback(f: { title: string; body: string; kind: FeedbackKind; context: FeedbackContext }) {
  const id = newId();
  store.setRow('feedback', id, {
    title: f.title.trim(),
    body: f.body.trim(),
    kind: f.kind,
    status: 'open',
    context: JSON.stringify(f.context),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return id;
}

export function updateFeedback(id: string, partial: Partial<Feedback>) {
  store.setPartialRow('feedback', id, { ...(partial as any), updatedAt: Date.now() });
}

export function deleteFeedback(id: string) {
  store.delRow('feedback', id);
}

export function getFeedback(id: string): Feedback {
  return store.getRow('feedback', id) as unknown as Feedback;
}

export function parseContext(json: string): FeedbackContext | undefined {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** A Markdown brief that can be pasted straight into a coding agent. */
export function feedbackToMarkdown(ids: string[]): string {
  const lines: string[] = [
    '# Notes app – feedback to implement',
    '',
    'You are working on the Notes app (Expo / React Native + react-native-web, TinyBase store).',
    'Implement the items below. Each was captured by the user while using the app; the',
    '"Context" line says where they were. Keep the app minimal and working on mobile and desktop.',
    'Ask before making large architectural changes.',
    '',
  ];
  ids.forEach((id, i) => {
    const f = getFeedback(id);
    const c = parseContext(f.context);
    lines.push(`## ${i + 1}. ${f.title || '(untitled)'}`);
    lines.push('');
    lines.push(`- Type: ${f.kind}`);
    lines.push(`- Id: ${id}`);
    if (c) lines.push(`- Context: ${contextLine(c)}`);
    if (f.body) {
      lines.push('');
      lines.push(f.body);
    }
    lines.push('');
  });
  return lines.join('\n');
}

/** Privacy-safe one-line context: screen · platform · window · time (no titles, no ids). */
export function contextLine(c: FeedbackContext): string {
  const screen = c.screen ?? (c.route ? screenName(c.route) : 'app');
  return `${screen} · ${c.platform} · window ${c.window} · ${c.time}`;
}

const ISSUE_LABEL: Record<FeedbackKind, string> = {
  feature: 'enhancement',
  layout: 'layout',
  bug: 'bug',
  idea: 'idea',
};

/** URL of GitHub's "new issue" form, prefilled from a feedback item. */
export function issueUrl(id: string): string {
  const f = getFeedback(id);
  const c = parseContext(f.context);
  const body = [
    f.body || '_No details._',
    '',
    '---',
    `Type: ${f.kind}${c ? `  \nContext: ${contextLine(c)}` : ''}`,
    '_Captured with the in-app feedback tool._',
  ].join('\n');
  const q = new URLSearchParams({ title: f.title || '(untitled)', body, labels: ISSUE_LABEL[f.kind] ?? f.kind });
  // GitHub rejects very long URLs; details beyond this are rare for quick captures.
  return `${REPO_URL}/issues/new?${q.toString()}`.slice(0, 7800);
}
