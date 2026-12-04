import React, { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import { useCell } from 'tinybase/ui-react';
import { updateBlock } from '@/data/model';
import {
  addDays, dateKey, describeDue, DueStatus, dueStatus, formatDue, fromKey, isDateKey, MONTH_NAMES, todayKey,
} from '@/lib/dueDate';
import { CalendarIcon, ChevronIcon, useIconScale } from './icons';
import { DialogFrame, spaceKey } from './primitives';
import { usePageSpaceColor } from './spaceColors';
import { Theme, useTheme } from './theme';

/** Today's 'YYYY-MM-DD', updated at midnight so labels and colours roll over by themselves. */
export function useToday(): string {
  const [today, setToday] = useState(todayKey);
  useEffect(() => {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(() => setToday(todayKey()), next.getTime() - now.getTime());
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

/** Today → the space's colour, overdue → danger, future and completed → muted. */
export function dueColor(status: DueStatus, spaceColor: string, t: Theme): string {
  if (status === 'today') return spaceColor;
  if (status === 'overdue') return t.danger;
  return t.muted;
}

/** "Today", "Tomorrow", "Mon 8 Dec", "3 Dec" – coloured by urgency; pressing it changes the date. */
export function DueLabel({
  due, checked, spaceColor, onPress, fontSize = 13, nativeID,
}: { due: string; checked: boolean; spaceColor: string; onPress?: () => void; fontSize?: number; nativeID?: string }) {
  const t = useTheme();
  const today = useToday();
  const status = dueStatus(due, checked, today);
  if (status === 'none') return null;
  const color = dueColor(status, spaceColor, t);
  return (
    <Pressable
      nativeID={nativeID}
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`${describeDue(due)}${status === 'overdue' ? ', overdue' : ''}. Change due date`}
      style={({ hovered }: any) => ({ borderRadius: 4, paddingHorizontal: 4, backgroundColor: hovered ? t.hover : 'transparent' })}
    >
      <Text numberOfLines={1} style={{ color, fontSize, fontWeight: status === 'today' || status === 'overdue' ? '600' : '400' }}>
        {formatDue(due, today)}
      </Text>
    </Pressable>
  );
}

/**
 * The quiet calendar button of a to-do without a date ("Set due date"): To-dos view, and the
 * to-do being edited on its page. Takes the room of its 21 px square; the touch target is larger.
 * `keepFocus` (web): pressing it leaves focus – and the caret – in the field being edited.
 */
export function DueButton({
  onPress, nativeID, keepFocus, tabIndex,
}: { onPress: () => void; nativeID?: string; keepFocus?: boolean; tabIndex?: 0 | -1 }) {
  const t = useTheme();
  const size = Math.round(15 * useIconScale(1.5)); // like the due label that takes its place
  return (
    <Pressable
      nativeID={nativeID}
      onPress={onPress}
      hitSlop={4}
      tabIndex={tabIndex}
      accessibilityRole="button"
      accessibilityLabel="Set due date"
      style={{ padding: 8, margin: -8 }}
      {...(keepFocus && Platform.OS === 'web' ? ({ onMouseDown: (e: any) => e.preventDefault() } as object) : null)}
    >
      {({ hovered, pressed }: any) => (
        <View style={{ padding: 3, borderRadius: 4, backgroundColor: hovered || pressed ? t.hover : 'transparent' }}>
          <CalendarIcon size={size} color={t.faint} />
        </View>
      )}
    </Pressable>
  );
}

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function Arrow({ dir, a11y, onPress }: { dir: 'left' | 'right'; a11y: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      role="button"
      onPress={onPress}
      accessibilityLabel={a11y}
      hitSlop={6}
      style={({ pressed, hovered }: any) => ({
        width: 32, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center',
        backgroundColor: pressed || hovered ? t.hover : 'transparent',
      })}
    >
      <ChevronIcon size={16} color={t.muted} dir={dir} />
    </Pressable>
  );
}

function Quick({ label, selected, color, onPress }: { label: string; selected: boolean; color: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      role="button"
      aria-pressed={selected}
      onPress={onPress}
      style={({ pressed, hovered }: any) => ({
        flex: 1, paddingVertical: 8, borderRadius: 6, borderWidth: 1, alignItems: 'center',
        borderColor: selected ? color : t.border,
        backgroundColor: pressed || hovered ? t.hover : 'transparent',
      })}
    >
      <Text style={{ color: t.text, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

/** The same day `n` months later (clamped to the month's last day). */
function addMonths(key: string, n: number): string {
  const d = fromKey(key);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d.getDate(), last));
  return dateKey(target);
}

/**
 * Month grid, weeks starting on Monday. One tab stop (the chosen day, else today, else the 1st);
 * ←→ day, ↑↓ week, PageUp/PageDown month, Home/End start/end of the week, Enter/Space picks.
 */
function Calendar({ value, today, color, onPick }: { value: string; today: string; color: string; onPick: (key: string) => void }) {
  const t = useTheme();
  const start = fromKey(isDateKey(value) ? value : today);
  const [month, setMonth] = useState({ y: start.getFullYear(), m: start.getMonth() });
  const [focusKey, setFocusKey] = useState(dateKey(start));
  const first = new Date(month.y, month.m, 1, 12);
  const lead = (first.getDay() + 6) % 7; // Monday = 0
  const days = new Date(month.y, month.m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => dateKey(new Date(month.y, month.m, i + 1, 12))),
  ];
  // Always six weeks, so the popover keeps its size (and position) when changing months.
  while (cells.length < 42) cells.push(null);
  const weeks = Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const shift = (d: number) => setMonth(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  // The tab stop stays in the month on screen (‹ › change it without moving focus).
  const stop = cells.includes(focusKey) ? focusKey : cells[lead]!;
  const moveTo = (key: string, grid: any) => {
    setFocusKey(key);
    // Web: focus the new tab stop once it has rendered (possibly in another month).
    requestAnimationFrame(() => grid?.querySelector?.('[role="gridcell"][tabindex="0"]')?.focus());
    const d = fromKey(key);
    if (d.getFullYear() !== month.y || d.getMonth() !== month.m) setMonth({ y: d.getFullYear(), m: d.getMonth() });
  };
  const onKey = (key: string, e: any) => {
    const k = e.nativeEvent?.key;
    if (e.nativeEvent?.metaKey || e.nativeEvent?.ctrlKey || e.nativeEvent?.altKey) return;
    const weekday = (fromKey(key).getDay() + 6) % 7;
    const next =
      k === 'ArrowLeft' ? addDays(key, -1)
      : k === 'ArrowRight' ? addDays(key, 1)
      : k === 'ArrowUp' ? addDays(key, -7)
      : k === 'ArrowDown' ? addDays(key, 7)
      : k === 'PageUp' ? addMonths(key, e.nativeEvent.shiftKey ? -12 : -1)
      : k === 'PageDown' ? addMonths(key, e.nativeEvent.shiftKey ? 12 : 1)
      : k === 'Home' ? addDays(key, -weekday)
      : k === 'End' ? addDays(key, 6 - weekday)
      : '';
    if (!next) return;
    e.preventDefault();
    moveTo(next, e.currentTarget?.closest?.('[role="grid"]'));
  };
  return (
    <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}>
        <Arrow dir="left" a11y="Previous month" onPress={() => shift(-1)} />
        <Text aria-live="polite" style={{ color: t.text, fontSize: 14, fontWeight: '600' }}>{`${MONTH_NAMES[month.m]} ${month.y}`}</Text>
        <Arrow dir="right" a11y="Next month" onPress={() => shift(1)} />
      </View>
      <View role="grid" aria-label={`${MONTH_NAMES[month.m]} ${month.y}`}>
        <View role="row" style={{ flexDirection: 'row' }}>
          {WEEK.map((w) => (
            <View key={w} role="columnheader" style={{ width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 4 }}>
              <Text style={{ color: t.muted, fontSize: 11 }}>{w}</Text>
            </View>
          ))}
        </View>
        {weeks.map((week, w) => (
          <View key={w} role="row" style={{ flexDirection: 'row' }}>
            {week.map((key, i) => {
              const selected = key === value;
              const isToday = key === today;
              return (
                <View key={key ?? `x${w * 7 + i}`} style={{ width: `${100 / 7}%`, height: 38, alignItems: 'center', justifyContent: 'center' }}>
                  {key && (
                    <Pressable
                      role={"gridcell" as any}
                      aria-selected={selected}
                      aria-current={isToday ? 'date' : undefined}
                      tabIndex={key === stop ? 0 : -1}
                      onFocus={() => setFocusKey(key)}
                      {...spaceKey(() => onPick(key), (e) => onKey(key, e))}
                      onPress={() => onPick(key)}
                      accessibilityLabel={describeDue(key).replace(/^Due /, '')}
                      style={({ pressed, hovered, focused }: any) => ({
                        width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                        borderWidth: (isToday && !selected) || focused ? 1.5 : 0,
                        borderColor: focused && !isToday ? t.text : color,
                        backgroundColor: selected ? color : pressed || hovered ? t.hover : 'transparent',
                      })}
                    >
                      <Text style={{ color: selected ? t.onSpace : isToday ? color : t.text, fontSize: 14, fontWeight: isToday || selected ? '600' : '400' }}>
                        {Number(key.slice(8))}
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

/** Quick choices (today, tomorrow, next week), a month calendar and Clear. `onPick('')` clears. */
export function DuePicker({ value, color, onPick }: { value: string; color: string; onPick: (key: string) => void }) {
  const t = useTheme();
  const today = useToday();
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Due date</Text>
        {isDateKey(value) && <Text style={{ color: t.muted, fontSize: 13 }}>{describeDue(value).replace(/^Due /, '')}</Text>}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 8 }}>
        <Quick label="Today" selected={value === today} color={color} onPress={() => onPick(today)} />
        <Quick label="Tomorrow" selected={value === addDays(today, 1)} color={color} onPress={() => onPick(addDays(today, 1))} />
        <Quick label="Next week" selected={value === addDays(today, 7)} color={color} onPress={() => onPick(addDays(today, 7))} />
      </View>
      <Calendar value={value} today={today} color={color} onPick={onPick} />
      {isDateKey(value) && (
        <>
          <View style={{ height: 1, backgroundColor: t.border }} />
          <Pressable
            role="button"
            onPress={() => onPick('')}
            style={({ pressed, hovered }: any) => ({ paddingHorizontal: 14, paddingVertical: 12, backgroundColor: pressed || hovered ? t.hover : 'transparent' })}
          >
            <Text style={{ color: t.danger, fontSize: 15 }}>Clear due date</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

/** Sets a to-do's due date (`due` cell). */
export function setDue(blockId: string, key: string) {
  updateBlock(blockId, { due: isDateKey(key) ? key : '' });
}

/** The picker as a dialog for one to-do block; `blockId` null = closed. */
export function DueDateModal({
  blockId,
  onClose,
  fallbackFocus,
}: {
  blockId: string | null;
  onClose: () => void;
  /** Focus on close when the opener was replaced (e.g. "Set due date" became the date label). */
  fallbackFocus?: () => any;
}) {
  const id = blockId ?? '__none__';
  const due = String(useCell('blocks', id, 'due') ?? '');
  const pageId = useCell('blocks', id, 'pageId') as string | undefined;
  const color = usePageSpaceColor(pageId);
  return (
    <Modal visible={!!blockId} transparent animationType="fade" onRequestClose={onClose}>
      <DialogFrame onClose={onClose} fallbackFocus={fallbackFocus} label="Due date" cardStyle={{ maxWidth: 360, overflow: 'hidden' }}>
          {blockId && (
            <DuePicker
              key={blockId}
              value={due}
              color={color}
              onPick={(k) => {
                setDue(blockId, k);
                onClose();
              }}
            />
          )}
      </DialogFrame>
    </Modal>
  );
}
