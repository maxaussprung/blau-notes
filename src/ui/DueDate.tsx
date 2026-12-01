import React, { useEffect, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useCell } from 'tinybase/ui-react';
import { updateBlock } from '@/data/model';
import {
  addDays, dateKey, describeDue, DueStatus, dueStatus, formatDue, fromKey, isDateKey, MONTH_NAMES, todayKey,
} from '@/lib/dueDate';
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
  due, checked, spaceColor, onPress, fontSize = 13,
}: { due: string; checked: boolean; spaceColor: string; onPress?: () => void; fontSize?: number }) {
  const t = useTheme();
  const today = useToday();
  const status = dueStatus(due, checked, today);
  if (status === 'none') return null;
  const color = dueColor(status, spaceColor, t);
  return (
    <Pressable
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

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function Arrow({ label, a11y, onPress }: { label: string; a11y: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={a11y}
      hitSlop={6}
      style={({ pressed, hovered }: any) => ({
        width: 32, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center',
        backgroundColor: pressed || hovered ? t.hover : 'transparent',
      })}
    >
      <Text style={{ color: t.muted, fontSize: 18 }}>{label}</Text>
    </Pressable>
  );
}

function Quick({ label, selected, color, onPress }: { label: string; selected: boolean; color: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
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

/** Month grid, weeks starting on Monday. */
function Calendar({ value, today, color, onPick }: { value: string; today: string; color: string; onPick: (key: string) => void }) {
  const t = useTheme();
  const start = fromKey(isDateKey(value) ? value : today);
  const [month, setMonth] = useState({ y: start.getFullYear(), m: start.getMonth() });
  const first = new Date(month.y, month.m, 1, 12);
  const lead = (first.getDay() + 6) % 7; // Monday = 0
  const days = new Date(month.y, month.m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => dateKey(new Date(month.y, month.m, i + 1, 12))),
  ];
  // Always six weeks, so the popover keeps its size (and position) when changing months.
  while (cells.length < 42) cells.push(null);
  const shift = (d: number) => setMonth(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  return (
    <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}>
        <Arrow label="‹" a11y="Previous month" onPress={() => shift(-1)} />
        <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }}>{`${MONTH_NAMES[month.m]} ${month.y}`}</Text>
        <Arrow label="›" a11y="Next month" onPress={() => shift(1)} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {WEEK.map((w) => (
          <View key={w} style={{ width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 4 }}>
            <Text style={{ color: t.muted, fontSize: 11 }}>{w}</Text>
          </View>
        ))}
        {cells.map((key, i) => {
          const selected = key === value;
          const isToday = key === today;
          return (
            <View key={key ?? `x${i}`} style={{ width: `${100 / 7}%`, height: 38, alignItems: 'center', justifyContent: 'center' }}>
              {key && (
                <Pressable
                  onPress={() => onPick(key)}
                  accessibilityLabel={describeDue(key).replace(/^Due /, '')}
                  accessibilityState={{ selected }}
                  style={({ pressed, hovered }: any) => ({
                    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                    borderWidth: isToday && !selected ? 1.5 : 0,
                    borderColor: color,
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
export function DueDateModal({ blockId, onClose }: { blockId: string | null; onClose: () => void }) {
  const t = useTheme();
  const id = blockId ?? '__none__';
  const due = String(useCell('blocks', id, 'due') ?? '');
  const pageId = useCell('blocks', id, 'pageId') as string | undefined;
  const color = usePageSpaceColor(pageId);
  return (
    <Modal visible={!!blockId} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
        <Pressable
          onPress={() => {}}
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 360, alignSelf: 'center', overflow: 'hidden' }}
        >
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
        </Pressable>
      </Pressable>
    </Modal>
  );
}
