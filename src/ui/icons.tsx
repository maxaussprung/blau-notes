import React from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import type { BlockType } from '@/data/model';

/**
 * The app's icons: Lucide line icons (https://lucide.dev, ISC licence – see LICENSE-lucide.txt next to this
 * file), drawn as SVG so they look the same in every engine and at every display scaling. This file is the one
 * place icons come from. Each icon fills a `size`×`size` box in `color` (usually theme `muted`) and is
 * decorative: the pressable around it carries the label.
 *
 * The shapes are copied from lucide-static 1.87.0 (`icon-nodes.json`) – only the icons used here, so the bundle
 * holds no icon set. To add one, copy its nodes from that file; don't draw new shapes by hand.
 */
type IconProps = { size?: number; color: string };

type Tag = 'path' | 'circle' | 'rect' | 'line';
type IconNode = readonly (readonly [Tag, Readonly<Record<string, string>>])[];

const ELEMENTS: Record<Tag, React.ComponentType<Record<string, string>>> = {
  path: Path as never,
  circle: Circle as never,
  rect: Rect as never,
  line: Line as never,
};

// Lucide icon nodes (24-unit grid, drawn with round-capped strokes).
const L = {
  menu: [['path', { d: 'M4 5h16' }], ['path', { d: 'M4 12h16' }], ['path', { d: 'M4 19h16' }]],
  arrowRightToLine: [['path', { d: 'M17 12H3' }], ['path', { d: 'm11 18 6-6-6-6' }], ['path', { d: 'M21 5v14' }]],
  arrowLeftToLine: [['path', { d: 'M3 19V5' }], ['path', { d: 'm13 6-6 6 6 6' }], ['path', { d: 'M7 12h14' }]],
  cornerDownLeft: [['path', { d: 'M20 4v7a4 4 0 0 1-4 4H4' }], ['path', { d: 'm9 10-5 5 5 5' }]],
  ellipsis: [['circle', { cx: '12', cy: '12', r: '1' }], ['circle', { cx: '19', cy: '12', r: '1' }], ['circle', { cx: '5', cy: '12', r: '1' }]],
  gripVertical: [
    ['circle', { cx: '9', cy: '12', r: '1' }], ['circle', { cx: '9', cy: '5', r: '1' }], ['circle', { cx: '9', cy: '19', r: '1' }],
    ['circle', { cx: '15', cy: '12', r: '1' }], ['circle', { cx: '15', cy: '5', r: '1' }], ['circle', { cx: '15', cy: '19', r: '1' }],
  ],
  undo2: [['path', { d: 'M9 14 4 9l5-5' }], ['path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11' }]],
  redo2: [['path', { d: 'm15 14 5-5-5-5' }], ['path', { d: 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13' }]],
  link: [
    ['path', { d: 'm11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13' }],
    ['path', { d: 'm13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11' }],
    ['path', { d: 'm9 15 6-6' }],
  ],
  squareCheck: [['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }], ['path', { d: 'm16 9-5.5 5.5L8 12' }]],
  circleCheck: [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'm16 9-5.5 5.5L8 12' }]],
  check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
  x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
  chevronRight: [['path', { d: 'm9 18 6-6-6-6' }]],
  chevronLeft: [['path', { d: 'm15 18-6-6 6-6' }]],
  chevronUp: [['path', { d: 'm18 15-6-6-6 6' }]],
  chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
  arrowRight: [['path', { d: 'M5 12h14' }], ['path', { d: 'm12 5 7 7-7 7' }]],
  arrowLeft: [['path', { d: 'm12 19-7-7 7-7' }], ['path', { d: 'M19 12H5' }]],
  arrowUp: [['path', { d: 'm5 12 7-7 7 7' }], ['path', { d: 'M12 19V5' }]],
  arrowDown: [['path', { d: 'M12 5v14' }], ['path', { d: 'm19 12-7 7-7-7' }]],
  arrowUpRight: [['path', { d: 'M7 7h10v10' }], ['path', { d: 'M7 17 17 7' }]],
  arrowUpDown: [['path', { d: 'm21 16-4 4-4-4' }], ['path', { d: 'M17 20V4' }], ['path', { d: 'm3 8 4-4 4 4' }], ['path', { d: 'M7 4v16' }]],
  file: [
    ['path', { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' }],
    ['path', { d: 'M14 2v5a1 1 0 0 0 1 1h5' }],
  ],
  notebook: [
    ['path', { d: 'M2 6h4' }], ['path', { d: 'M2 10h4' }], ['path', { d: 'M2 14h4' }], ['path', { d: 'M2 18h4' }],
    ['rect', { width: '16', height: '20', x: '4', y: '2', rx: '2' }], ['path', { d: 'M16 2v20' }],
  ],
  pencil: [
    ['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }],
    ['path', { d: 'm15 5 4 4' }],
  ],
  appWindow: [['rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' }], ['path', { d: 'M10 4v4' }], ['path', { d: 'M2 8h20' }], ['path', { d: 'M6 4v4' }]],
  house: [
    ['path', { d: 'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8' }],
    ['path', { d: 'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
  ],
  table: [['path', { d: 'M12 3v18' }], ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }], ['path', { d: 'M3 9h18' }], ['path', { d: 'M3 15h18' }]],
  list: [
    ['path', { d: 'M3 5h.01' }], ['path', { d: 'M3 12h.01' }], ['path', { d: 'M3 19h.01' }],
    ['path', { d: 'M8 5h13' }], ['path', { d: 'M8 12h13' }], ['path', { d: 'M8 19h13' }],
  ],
  quote: [
    ['path', { d: 'M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z' }],
    ['path', { d: 'M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z' }],
  ],
  italic: [['line', { x1: '19', x2: '10', y1: '4', y2: '4' }], ['line', { x1: '14', x2: '5', y1: '20', y2: '20' }], ['line', { x1: '15', x2: '9', y1: '4', y2: '20' }]],
  codeXml: [['path', { d: 'm18 16 4-4-4-4' }], ['path', { d: 'm6 8-4 4 4 4' }], ['path', { d: 'm14.5 4-5 16' }]],
  image: [
    ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' }],
    ['circle', { cx: '9', cy: '9', r: '2' }],
    ['path', { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }],
  ],
  minus: [['path', { d: 'M5 12h14' }]],
  trash: [
    ['path', { d: 'M10 11v6' }], ['path', { d: 'M14 11v6' }], ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }],
    ['path', { d: 'M3 6h18' }], ['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }],
  ],
  calendar: [['path', { d: 'M8 2v3' }], ['path', { d: 'M16 2v3' }], ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }], ['path', { d: 'M3 9h18' }]],
  settings: [
    ['path', { d: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  keyboard: [
    ['path', { d: 'M10 8h.01' }], ['path', { d: 'M12 12h.01' }], ['path', { d: 'M14 8h.01' }], ['path', { d: 'M16 12h.01' }],
    ['path', { d: 'M18 8h.01' }], ['path', { d: 'M6 8h.01' }], ['path', { d: 'M7 16h10' }], ['path', { d: 'M8 12h.01' }],
    ['rect', { width: '20', height: '16', x: '2', y: '4', rx: '2' }],
  ],
  star: [
    ['path', { d: 'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z' }],
  ],
  messageSquare: [
    ['path', { d: 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z' }],
  ],
  cloud: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9' }]],
  cloudCheck: [['path', { d: 'm17 15-5.5 5.5L9 18' }], ['path', { d: 'M5.516 16.07A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 3.501 7.327' }]],
  cloudSync: [
    ['path', { d: 'm17 18-1.535 1.605a5 5 0 0 1-8-1.5' }], ['path', { d: 'M17 22v-4h-4' }],
    ['path', { d: 'M20.996 15.251A4.5 4.5 0 0 0 17.495 8h-1.79a7 7 0 1 0-12.709 5.607' }],
    ['path', { d: 'M7 10v4h4' }], ['path', { d: 'm7 14 1.535-1.605a5 5 0 0 1 8 1.5' }],
  ],
  cloudOff: [
    ['path', { d: 'M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057' }],
    ['path', { d: 'M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78' }], ['path', { d: 'm2 2 20 20' }],
  ],
  cloudExclamationPoint: [
    ['path', { d: 'M12 12v4' }], ['path', { d: 'M12 20h.01' }],
    ['path', { d: 'M8.128 16.949A7 7 0 1 1 15.71 8h1.79a1 1 0 0 1 0 9h-1.642' }],
  ],
  cloudDownload: [
    ['path', { d: 'M12 21v-8' }], ['path', { d: 'M5 16.748A7 7 0 1 1 15.71 9h1.79a4.5 4.5 0 0 1 1.5 8.742' }], ['path', { d: 'm9 18 3 3 3-3' }],
  ],
} satisfies Record<string, IconNode>;

/**
 * Stroke width in px for an icon of `size`: one weight for every icon, so none looks heavier than its
 * neighbours. Lucide's own (2 of 24 units) gets hairline-thin at sidebar sizes on 100 % screens (1.33 px at 16),
 * so it is about 1.5 px at 16 and grows to 2 px at 22 and up; at least 1.25 px for the smallest chevrons.
 */
const strokeOf = (size: number) => Math.min(2, Math.max(1.25, Math.round(size * 0.094 * 8) / 8));

/**
 * Native: icons next to text follow the system text size like the text does (`fontScale`), at most `max` times
 * their size (and at least `min`) so toolbars and menus keep their layout at the largest accessibility sizes.
 * Web: 1 (browser zoom scales everything already). Use as `Math.round(16 * k)`.
 */
export function useIconScale(max = Infinity, min = 0): number {
  const { fontScale } = useWindowDimensions();
  return Platform.OS === 'web' ? 1 : Math.max(min, Math.min(fontScale, max));
}

/** Width of the space badge at the top of the sidebar (before text scaling). */
export const LEAD_WIDTH = 22;

/**
 * Holds the leading icon of a top sidebar row (notebook, space, To-dos) in the space badge's width, centred, so
 * their icons and labels line up.
 */
export function LeadSlot({ children }: { children: React.ReactNode }) {
  const width = Math.round(LEAD_WIDTH * useIconScale());
  return <View style={{ width, alignItems: 'center' }}>{children}</View>;
}

/** Draws `node` in a `size`×`size` box, hidden from screen readers and from touches. */
function Icon({ node, size, color, children }: { node: IconNode; size: number; color: string; children?: React.ReactNode }) {
  return (
    <View
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={(strokeOf(size) * 24) / size}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
        {node.map(([tag, props], i) => {
          const El = ELEMENTS[tag];
          return <El key={String(i)} {...props} />;
        })}
      </Svg>
    </View>
  );
}

/** Defines an icon component from Lucide nodes. */
const icon = (node: IconNode, name: string) => {
  const C = ({ size = 20, color }: IconProps) => <Icon node={node} size={size} color={color} />;
  C.displayName = name;
  return C;
};

export const TrashIcon = icon(L.trash, 'TrashIcon');
export const CalendarIcon = icon(L.calendar, 'CalendarIcon');
export const SettingsIcon = icon(L.settings, 'SettingsIcon');
export const KeyboardIcon = icon(L.keyboard, 'KeyboardIcon');
/** Speech bubble: feedback. */
export const FeedbackIcon = icon(L.messageSquare, 'FeedbackIcon');
/** The sidebar / menu button. */
export const MenuIcon = icon(L.menu, 'MenuIcon');
/** Arrow pointing right at a bar (the Tab key): indent. */
export const IndentIcon = icon(L.arrowRightToLine, 'IndentIcon');
/** Arrow pointing left at a bar: outdent. */
export const OutdentIcon = icon(L.arrowLeftToLine, 'OutdentIcon');
/** The Return key's arrow: new block below. */
export const ReturnIcon = icon(L.cornerDownLeft, 'ReturnIcon');
/** Three dots in a row: more actions. */
export const MoreIcon = icon(L.ellipsis, 'MoreIcon');
/** Two columns of three dots: the drag handle of a block. */
export const GripIcon = icon(L.gripVertical, 'GripIcon');
export const UndoIcon = icon(L.undo2, 'UndoIcon');
export const RedoIcon = icon(L.redo2, 'RedoIcon');
export const LinkIcon = icon(L.link, 'LinkIcon');
/** Square with a ✓: a checkbox (stays on its page). */
export const CheckboxIcon = icon(L.squareCheck, 'CheckboxIcon');
/** Circle with a ✓: a to-do (round, like the block). */
export const TaskIcon = icon(L.circleCheck, 'TaskIcon');
/** A plain ✓: select. */
export const CheckIcon = icon(L.check, 'CheckIcon');
export const PlusIcon = icon(L.plus, 'PlusIcon');
export const CloseIcon = icon(L.x, 'CloseIcon');
/** An arrow up beside an arrow down: reorder. */
export const ReorderIcon = icon(L.arrowUpDown, 'ReorderIcon');
/** A page – the same icon everywhere a page is shown (sidebar, blocks, inline links, pickers, Trash); only the size differs. */
export const PageIcon = icon(L.file, 'PageIcon');
/** A house: the space's root page. */
export const HomeIcon = icon(L.house, 'HomeIcon');
/** A notebook: a whole set of spaces (the switcher at the top of the sidebar). */
export const NotebookIcon = icon(L.notebook, 'NotebookIcon');
/** A pencil: rename. */
export const RenameIcon = icon(L.pencil, 'RenameIcon');
/** A window: open in a new window (desktop app). */
export const WindowIcon = icon(L.appWindow, 'WindowIcon');
/** Sync: a notebook that syncs (not open here) · synced · syncing · local only / offline · full or not syncing. */
export const CloudIcon = icon(L.cloud, 'CloudIcon');
export const CloudCheckIcon = icon(L.cloudCheck, 'CloudCheckIcon');
export const CloudSyncIcon = icon(L.cloudSync, 'CloudSyncIcon');
export const CloudOffIcon = icon(L.cloudOff, 'CloudOffIcon');
export const CloudAlertIcon = icon(L.cloudExclamationPoint, 'CloudAlertIcon');
/** "New notebook… → From sync". */
export const CloudDownloadIcon = icon(L.cloudDownload, 'CloudDownloadIcon');

/**
 * A star: the primary space (space switcher). Outline in `color`; `fill` fills the same shape (the primary one),
 * drawn in the same stroke weight as every other icon.
 */
export function StarIcon({ size = 20, color, fill }: IconProps & { fill?: string }) {
  if (!fill) return <Icon node={L.star} size={size} color={color} />;
  return <Icon node={L.star.map(([tag, props]) => [tag, { ...props, fill }] as const)} size={size} color={color} />;
}

const TableIcon = icon(L.table, 'TableIcon');
const BulletListIcon = icon(L.list, 'BulletListIcon');
const QuoteIcon = icon(L.quote, 'QuoteIcon');
const ImageIcon = icon(L.image, 'ImageIcon');
const DividerIcon = icon(L.minus, 'DividerIcon');
export const ItalicIcon = icon(L.italic, 'ItalicIcon');
/** Angle brackets around a slash: code. */
export const CodeIcon = icon(L.codeXml, 'CodeIcon');

/** Lucide's table with its top row filled: the header row. */
export function HeaderRowIcon({ size = 20, color }: IconProps) {
  return (
    <Icon node={L.table} size={size} color={color}>
      {/* The band between the table's top edge and its first row line (the table's own outline: 3,3 – 21,9, radius 2). */}
      <Path d="M3 9V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4z" fill={color} />
    </Icon>
  );
}

type Dir = 'up' | 'down' | 'left' | 'right';
const CHEVRONS: Record<Dir, IconNode> = { right: L.chevronRight, left: L.chevronLeft, up: L.chevronUp, down: L.chevronDown };
const ARROWS: Record<Dir | 'up-right', IconNode> = { right: L.arrowRight, left: L.arrowLeft, up: L.arrowUp, down: L.arrowDown, 'up-right': L.arrowUpRight };

/** An open angle pointing in `dir`: disclosure (sidebar tree, space switcher), previous / next. */
export function ChevronIcon({ size = 20, color, dir }: IconProps & { dir: Dir }) {
  return <Icon node={CHEVRONS[dir]} size={size} color={color} />;
}

/** A straight arrow pointing in `dir` (`up-right`: move somewhere else). */
export function ArrowIcon({ size = 20, color, dir }: IconProps & { dir: Dir | 'up-right' }) {
  return <Icon node={ARROWS[dir]} size={size} color={color} />;
}

const TYPE_LETTERS: Partial<Record<BlockType, string>> = { text: 'Aa', h1: 'H1', h2: 'H2', h3: 'H3', numbered: '1.' };

/** The icon of a block type (slash menu, "Turn into", Trash): letters for text and headings, icons for the rest. */
export function BlockTypeIcon({ type, size = 16, color }: IconProps & { type: BlockType }) {
  const p = { size, color };
  switch (type) {
    case 'page': return <PageIcon {...p} />;
    case 'task': return <TaskIcon {...p} />;
    case 'todo': return <CheckboxIcon {...p} />;
    case 'bullet': return <BulletListIcon {...p} />;
    case 'quote': return <QuoteIcon {...p} />;
    case 'code': return <CodeIcon {...p} />;
    case 'image': return <ImageIcon {...p} />;
    case 'table': return <TableIcon {...p} />;
    case 'divider': return <DividerIcon {...p} />;
    default:
      return (
        <View style={{ minWidth: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          {/* `size` already follows the system text size where it should (useIconScale). */}
          <Text allowFontScaling={false} style={{ color, fontSize: Math.round(size * 0.8), lineHeight: size, fontWeight: '600' }}>
            {TYPE_LETTERS[type] ?? ''}
          </Text>
        </View>
      );
  }
}
