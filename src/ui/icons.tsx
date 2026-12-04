import React from 'react';
import { PixelRatio, Platform, Text, useWindowDimensions, View } from 'react-native';
import type { BlockType } from '@/data/model';

/**
 * Small line icons drawn with Views (like the ✓ in CheckBox.tsx), so they look the same on every platform and
 * font – emoji such as 🗑 or ⚙️ render flat, coloured or not at all depending on the system. Each icon
 * fills a `size`×`size` box and is drawn in `color` (usually theme `muted`).
 */
type IconProps = { size?: number; color: string };

/** Device pixels per point: lines and edges are snapped to this grid so they stay crisp (1× desktop screens too). */
const PX = PixelRatio.get();

/**
 * Stroke width for an icon of `size`: about 0.09 of the size, in half points (whole pixels on 1× screens) –
 * 1.5 up to 18, 2 at 20–26. (0.1 made 18 jump to 2 and look bold next to 14–16 pt text.)
 */
const strokeOf = (size: number) => (PX >= 2 ? Math.max(1.5, Math.round(size * 0.18) / 2) : Math.max(1, Math.round(size * 0.09)));

/**
 * Native: icons next to text follow the system text size like the text does (`fontScale`), at most `max` times
 * their size (and at least `min`) so toolbars and menus keep their layout at the largest accessibility sizes.
 * Web: 1 (browser zoom scales everything already). Use as `Math.round(16 * k)`.
 */
export function useIconScale(max = Infinity, min = 0): number {
  const { fontScale } = useWindowDimensions();
  return Platform.OS === 'web' ? 1 : Math.max(min, Math.min(fontScale, max));
}

function Box({ size, children }: { size: number; children: React.ReactNode }) {
  return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{children}</View>;
}

/** Trash can: handle, lid and a body with a centre rib. */
export function TrashIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.34,
          height: size * 0.14,
          borderWidth: s,
          borderBottomWidth: 0,
          borderColor: color,
          borderTopLeftRadius: 1.5,
          borderTopRightRadius: 1.5,
        }}
      />
      <View style={{ width: size * 0.84, height: s, backgroundColor: color, borderRadius: s / 2 }} />
      <View
        style={{
          width: size * 0.62,
          height: size * 0.6,
          marginTop: size * 0.06,
          borderWidth: s,
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: size * 0.12,
          borderBottomRightRadius: size * 0.12,
          alignItems: 'center',
        }}
      >
        <View style={{ width: s, height: size * 0.38, marginTop: size * 0.06, backgroundColor: color, borderRadius: s / 2 }} />
      </View>
    </Box>
  );
}

/** Calendar page: outline with a header band and two binder rings. */
export function CalendarIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  const ring = { position: 'absolute' as const, top: -size * 0.1, width: s, height: size * 0.22, backgroundColor: color, borderRadius: s / 2 };
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.84,
          height: size * 0.76,
          marginTop: size * 0.08,
          borderWidth: s,
          borderTopWidth: size * 0.2,
          borderColor: color,
          borderRadius: size * 0.14,
        }}
      >
        <View style={[ring, { left: size * 0.18 }]} />
        <View style={[ring, { right: size * 0.18 }]} />
      </View>
    </Box>
  );
}

/** Gear: a ring with eight teeth (four rotated bars whose middles are transparent). */
export function SettingsIcon({ size = 16, color }: IconProps) {
  const tooth = size * 0.18;
  return (
    <Box size={size}>
      {[0, 45, 90, 135].map((deg) => (
        <View
          key={deg}
          style={{
            position: 'absolute',
            width: size * 0.2,
            height: size,
            borderTopWidth: tooth,
            borderBottomWidth: tooth,
            borderColor: color,
            borderRadius: 1,
            transform: [{ rotate: `${deg}deg` }],
          }}
        />
      ))}
      <View
        style={{
          width: size * 0.7,
          height: size * 0.7,
          borderRadius: size,
          borderWidth: size * 0.15,
          borderColor: color,
        }}
      />
    </Box>
  );
}

/** Keyboard: a rounded outline with two rows of keys and a space bar. */
export function KeyboardIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  const key = Math.max(1.5, size * 0.12);
  const row = (top: number) => (
    <View style={{ position: 'absolute', top, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: key * 0.9 }}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ width: key, height: key, borderRadius: key / 4, backgroundColor: color }} />
      ))}
    </View>
  );
  return (
    <Box size={size}>
      <View style={{ width: size, height: size * 0.72, borderRadius: size * 0.14, borderWidth: s, borderColor: color }}>
        {row(size * 0.08)}
        {row(size * 0.08 + key * 1.5)}
        <View
          style={{
            position: 'absolute',
            bottom: size * 0.07,
            left: size * 0.3 - s,
            right: size * 0.3 - s,
            height: key * 0.8,
            borderRadius: key / 4,
            backgroundColor: color,
          }}
        />
      </View>
    </Box>
  );
}

/** Speech bubble with a tail at the bottom left. */
export function FeedbackIcon({ size = 16, color }: IconProps) {
  const s = strokeOf(size);
  return (
    <Box size={size}>
      <View
        style={{
          width: size * 0.9,
          height: size * 0.66,
          marginTop: -size * 0.14,
          borderWidth: s,
          borderColor: color,
          borderRadius: size * 0.2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: size * 0.46, height: s, backgroundColor: color, borderRadius: s / 2 }} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: size * 0.22,
          bottom: size * 0.06,
          width: 0,
          height: 0,
          borderLeftWidth: size * 0.22,
          borderTopWidth: size * 0.22,
          borderLeftColor: 'transparent',
          borderTopColor: color,
        }}
      />
    </Box>
  );
}

// ── Stroke icons ────────────────────────────────────────────────────────────────────────────────
// The icons below are drawn on a 20-unit grid with round-capped strokes of one width (`strokeOf`), so
// they share weight, size and centre: toolbar, header, sidebar and menus use them instead of text
// glyphs (⇥ ↵ ☰ …) and emoji (🔗 📄 🗑), which every platform draws in another font, size and colour.

/** Onto the device pixel grid (half points on 2× screens, as before; whole pixels on 1×). */
const snap = (v: number) => Math.round(v * PX) / PX;

type Seg = [x1: number, y1: number, x2: number, y2: number];

/**
 * A round-capped stroke between two points (px, centre line). The edges of a straight one sit on the pixel
 * grid, so strokes that meet (a sheet's corners) share their edges; a slanted one ends where those would.
 */
function Stroke({ seg: [x1, y1, x2, y2], s, color }: { seg: Seg; s: number; color: string }) {
  const base = { position: 'absolute' as const, backgroundColor: color, borderRadius: s / 2 };
  const lo = (v: number) => snap(v - s / 2); // near edge of a stroke centred on v
  if (y1 === y2) {
    const left = lo(Math.min(x1, x2));
    return <View style={[base, { left, top: lo(y1), width: lo(Math.max(x1, x2)) + s - left, height: s }]} />;
  }
  if (x1 === x2) {
    const top = lo(Math.min(y1, y2));
    return <View style={[base, { left: lo(x1), top, width: s, height: lo(Math.max(y1, y2)) + s - top }]} />;
  }
  const [a, b, c, d] = [lo(x1) + s / 2, lo(y1) + s / 2, lo(x2) + s / 2, lo(y2) + s / 2];
  const len = Math.hypot(c - a, d - b) + s;
  const deg = (Math.atan2(d - b, c - a) * 180) / Math.PI;
  return <View style={[base, { left: (a + c) / 2 - len / 2, top: (b + d) / 2 - s / 2, width: len, height: s, transform: [{ rotate: `${deg}deg` }] }]} />;
}

/**
 * The 20-unit canvas: `segs` are strokes in grid units; `children` (arcs, outlines, dots) are placed
 * absolutely by the icon. `rotate` / `flip` turn the whole drawing (arrows and chevrons in four directions).
 */
function Canvas({
  size,
  color,
  segs = [],
  rotate,
  flip,
  stroke,
  children,
}: {
  size: number;
  color: string;
  segs?: Seg[];
  rotate?: number;
  flip?: boolean;
  /** Width of `segs` if not the icon's usual stroke. */
  stroke?: number;
  children?: React.ReactNode;
}) {
  const s = stroke ?? strokeOf(size);
  const g = size / 20;
  const transform = [...(rotate ? [{ rotate: `${rotate}deg` }] : []), ...(flip ? [{ scaleX: -1 }] : [])];
  return (
    <View style={[{ width: size, height: size }, transform.length ? { transform } : null]}>
      {children}
      {segs.map((seg, i) => (
        <Stroke key={i} seg={[seg[0] * g, seg[1] * g, seg[2] * g, seg[3] * g]} s={s} color={color} />
      ))}
    </View>
  );
}

/** A filled dot centred on (x, y), in px. */
function Dot({ x, y, d: raw, color }: { x: number; y: number; d: number; color: string }) {
  const d = snap(raw);
  return <View style={{ position: 'absolute', left: snap(x - d / 2), top: snap(y - d / 2), width: d, height: d, borderRadius: d / 2, backgroundColor: color }} />;
}

/** An outlined, rounded rectangle (px), centring what it holds. */
function Outline({ x, y, w, h, r, s, color, children }: { x: number; y: number; w: number; h: number; r: number; s: number; color: string; children?: React.ReactNode }) {
  return (
    <View style={{ position: 'absolute', left: snap(x), top: snap(y), width: snap(w), height: snap(h), borderWidth: s, borderColor: color, borderRadius: r, alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </View>
  );
}

/** Three bars: the sidebar / menu button. */
export function MenuIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[3, 5, 17, 5], [3, 10, 17, 10], [3, 15, 17, 15]]} />;
}

const TAB: Seg[] = [[17.5, 4.5, 17.5, 15.5], [2.5, 10, 13, 10], [13, 10, 9, 6], [13, 10, 9, 14]];

/** Arrow pointing right at a bar (the Tab key): indent. */
export function IndentIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={TAB} />;
}

/** Arrow pointing left at a bar: outdent. */
export function OutdentIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} flip segs={TAB} />;
}

/** The Return key's arrow (down, then left): new block below. */
export function ReturnIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[16, 4.5, 16, 12], [16, 12, 4, 12], [4, 12, 7.5, 8.5], [4, 12, 7.5, 15.5]]} />;
}

/** Three dots in a row: more actions. */
export function MoreIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  const d = strokeOf(size) * 1.5;
  return (
    <Canvas size={size} color={color}>
      {[4, 10, 16].map((x) => (
        <Dot key={x} x={x * g} y={10 * g} d={d} color={color} />
      ))}
    </Canvas>
  );
}

/** Two columns of three dots: the drag handle of a block. */
export function GripIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  const d = strokeOf(size) * 1.5;
  return (
    <Canvas size={size} color={color}>
      {[7, 13].map((x) => [5, 10, 15].map((y) => <Dot key={`${x}:${y}`} x={x * g} y={y * g} d={d} color={color} />))}
    </Canvas>
  );
}

/** A U-turn arrow pointing back to the left: undo. `flip` mirrors it into redo. */
function TurnIcon({ size = 20, color, flip }: IconProps & { flip?: boolean }) {
  const s = strokeOf(size);
  const g = size / 20;
  return (
    <Canvas size={size} color={color} flip={flip} segs={[[3.5, 7.5, 12, 7.5], [3.5, 7.5, 7, 4], [3.5, 7.5, 7, 11], [8, 15.5, 12, 15.5]]}>
      {/* The turn: the right half of a ring. */}
      <View
        style={{
          position: 'absolute',
          left: 12 * g,
          top: snap(7.5 * g - s / 2),
          width: 4 * g + s / 2,
          height: snap(8 * g + s),
          borderWidth: s,
          borderLeftWidth: 0,
          borderColor: color,
          borderTopRightRadius: 4 * g + s / 2,
          borderBottomRightRadius: 4 * g + s / 2,
        }}
      />
    </Canvas>
  );
}

export function UndoIcon(p: IconProps) {
  return <TurnIcon {...p} />;
}

export function RedoIcon(p: IconProps) {
  return <TurnIcon {...p} flip />;
}

/** Two chain links joined by a bar, tilted. */
export function LinkIcon({ size = 20, color }: IconProps) {
  const s = strokeOf(size);
  const g = size / 20;
  const half = { position: 'absolute' as const, top: 6.25 * g, width: 7.5 * g, height: 7.5 * g, borderWidth: s, borderColor: color };
  return (
    <Canvas size={size} color={color} rotate={-45} segs={[[7, 10, 13, 10]]}>
      <View style={[half, { left: g, borderRightWidth: 0, borderTopLeftRadius: 3.75 * g, borderBottomLeftRadius: 3.75 * g }]} />
      <View style={[half, { left: 11.5 * g, borderLeftWidth: 0, borderTopRightRadius: 3.75 * g, borderBottomRightRadius: 3.75 * g }]} />
    </Canvas>
  );
}

/** The ✓ inside the checkbox and to-do icons. */
const TICK: Seg[] = [[6.5, 10.5, 9, 13], [9, 13, 13.5, 7.5]];

/**
 * The ✓'s stroke: below 20 px a little lighter than the outline (at 14–18 px a full stroke filled the small
 * box and read heavy); from 20 px (the phone toolbar) the same as the outline.
 */
const tickOf = (size: number) => (size >= 20 ? strokeOf(size) : Math.max(1, snap(strokeOf(size) * 0.75)));

/** Outlined square with a ✓: a checkbox (stays on its page). */
export function CheckboxIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  return (
    <Canvas size={size} color={color} segs={TICK} stroke={tickOf(size)}>
      <Outline x={2.5 * g} y={2.5 * g} w={15 * g} h={15 * g} r={4 * g} s={strokeOf(size)} color={color} />
    </Canvas>
  );
}

/** Ring with a ✓: a to-do (round, like the block). */
export function TaskIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  return (
    <Canvas size={size} color={color} segs={TICK} stroke={tickOf(size)}>
      <Outline x={2 * g} y={2 * g} w={16 * g} h={16 * g} r={8 * g} s={strokeOf(size)} color={color} />
    </Canvas>
  );
}

/** A plain ✓: select. */
export function CheckIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[3.5, 10.5, 8, 15], [8, 15, 16.5, 5]]} />;
}

export function PlusIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[4, 10, 16, 10], [10, 4, 10, 16]]} />;
}

export function CloseIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[5, 5, 15, 15], [15, 5, 5, 15]]} />;
}

type Dir = 'up' | 'down' | 'left' | 'right';
const TURN: Record<Dir, number> = { right: 0, down: 90, left: 180, up: -90 };

/** An open angle pointing in `dir`: disclosure (sidebar tree, space switcher), previous / next. */
export function ChevronIcon({ size = 20, color, dir }: IconProps & { dir: Dir }) {
  return <Canvas size={size} color={color} rotate={TURN[dir]} segs={[[7.5, 4.5, 13, 10], [13, 10, 7.5, 15.5]]} />;
}

/** A straight arrow pointing in `dir` (`up-right`: move somewhere else). */
export function ArrowIcon({ size = 20, color, dir }: IconProps & { dir: Dir | 'up-right' }) {
  const away = dir === 'up-right';
  return (
    <Canvas
      size={size}
      color={color}
      rotate={away ? -45 : TURN[dir]}
      segs={away ? [[2.5, 10, 17.5, 10], [17.5, 10, 12.5, 5], [17.5, 10, 12.5, 15]] : [[3.5, 10, 16.5, 10], [16.5, 10, 12, 5.5], [16.5, 10, 12, 14.5]]}
    />
  );
}

/** An arrow up beside an arrow down: reorder. */
export function ReorderIcon({ size = 20, color }: IconProps) {
  return (
    <Canvas
      size={size}
      color={color}
      segs={[
        [6, 3.5, 6, 16.5], [6, 3.5, 2.5, 7], [6, 3.5, 9.5, 7],
        [14, 3.5, 14, 16.5], [14, 16.5, 10.5, 13], [14, 16.5, 17.5, 13],
      ]}
    />
  );
}

/** A sheet with a folded (cut) top-right corner; from 18 px two lines of text on it. */
const SHEET: Seg[] = [[4, 2.5, 11.5, 2.5], [11.5, 2.5, 16, 7], [16, 7, 16, 17.5], [16, 17.5, 4, 17.5], [4, 17.5, 4, 2.5]];
const SHEET_TEXT: Seg[] = [[7.5, 10.5, 12.5, 10.5], [7.5, 14, 11, 14]];

/**
 * A page. Below 18 px only the sheet with its corner: lines inside ran together at 12–16 px (inline links in
 * small text, the sidebar) – the cut corner alone reads as a page.
 */
export function PageIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={size >= 18 ? [...SHEET, ...SHEET_TEXT] : SHEET} />;
}

/** A house: roof and walls (the space's root page). */
export function HomeIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  return (
    <Canvas size={size} color={color} segs={[[2.5, 9.5, 10, 3], [10, 3, 17.5, 9.5]]}>
      <View
        style={{
          position: 'absolute',
          left: snap(4.5 * g),
          top: 9.5 * g,
          width: snap(11 * g),
          height: 8 * g,
          borderWidth: strokeOf(size),
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: 2 * g,
          borderBottomRightRadius: 2 * g,
        }}
      />
    </Canvas>
  );
}

/** A grid: outline with one row line and one column line. */
export function TableIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  return (
    <Canvas size={size} color={color} segs={[[3.5, 8.5, 16.5, 8.5], [8.5, 4.5, 8.5, 15.5]]}>
      <Outline x={2.5 * g} y={3.5 * g} w={15 * g} h={13 * g} r={2.5 * g} s={strokeOf(size)} color={color} />
    </Canvas>
  );
}

/**
 * The table grid of `TableIcon` with its top row filled: the header row. The body keeps a column and a row
 * line so it reads as a table, not as a window with a title bar.
 */
export function HeaderRowIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  const s = strokeOf(size);
  return (
    <Canvas size={size} color={color} segs={[[8.5, 8.5, 8.5, 15.5], [3.5, 12.5, 16.5, 12.5]]}>
      <View
        style={{
          position: 'absolute',
          left: snap(2.5 * g),
          top: snap(3.5 * g),
          width: snap(15 * g),
          height: snap(13 * g),
          borderWidth: s,
          borderTopWidth: snap(5 * g + s / 2),
          borderColor: color,
          borderRadius: 2.5 * g,
        }}
      />
    </Canvas>
  );
}

/** Three bulleted lines. */
export function BulletListIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  const d = strokeOf(size) * 1.5;
  return (
    <Canvas size={size} color={color} segs={[[8, 5, 17, 5], [8, 10, 17, 10], [8, 15, 17, 15]]}>
      {[5, 10, 15].map((y) => (
        <Dot key={y} x={3.5 * g} y={y * g} d={d} color={color} />
      ))}
    </Canvas>
  );
}

/** A pair of opening quotation marks: each a dot with a tail going up. */
export function QuoteIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  return (
    <Canvas size={size} color={color} segs={[[3.5, 11.5, 6.5, 5.5], [11.5, 11.5, 14.5, 5.5]]}>
      <Dot x={5.5 * g} y={12.5 * g} d={6 * g} color={color} />
      <Dot x={13.5 * g} y={12.5 * g} d={6 * g} color={color} />
    </Canvas>
  );
}

/** A slanted stem with two serifs: italic. */
export function ItalicIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[11.5, 4.5, 8.5, 15.5], [8.5, 4.5, 14.5, 4.5], [5.5, 15.5, 11.5, 15.5]]} />;
}

/** Angle brackets around a slash: code. */
export function CodeIcon({ size = 20, color }: IconProps) {
  return (
    <Canvas
      size={size}
      color={color}
      segs={[[6.5, 6, 2.5, 10], [2.5, 10, 6.5, 14], [13.5, 6, 17.5, 10], [17.5, 10, 13.5, 14], [11.5, 4.5, 8.5, 15.5]]}
    />
  );
}

/** A framed picture: sun and a hill. */
export function ImageIcon({ size = 20, color }: IconProps) {
  const g = size / 20;
  const s = strokeOf(size);
  return (
    <Canvas size={size} color={color} segs={[[4.5, 14.5, 11, 9.5], [11, 9.5, 15.5, 13]]}>
      <Outline x={2.5 * g} y={3.5 * g} w={15 * g} h={13 * g} r={2.5 * g} s={s} color={color} />
      <Dot x={6.5 * g} y={7.5 * g} d={s * 1.5} color={color} />
    </Canvas>
  );
}

/** A single rule: divider. */
export function DividerIcon({ size = 20, color }: IconProps) {
  return <Canvas size={size} color={color} segs={[[2.5, 10, 17.5, 10]]} />;
}

const TYPE_LETTERS: Partial<Record<BlockType, string>> = { text: 'Aa', h1: 'H1', h2: 'H2', h3: 'H3', numbered: '1.' };

/** The icon of a block type (slash menu, "Turn into"): letters for text and headings, drawn icons for the rest. */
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
