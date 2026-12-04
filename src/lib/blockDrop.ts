/**
 * Where blocks dragged in the page editor land (src/editor/PageEditor.tsx). Pure, so `npm run test:model` checks it.
 *
 * - Over the middle half of a sub-page block that accepts the drop: **into** that page (the blocks move to its end).
 * - Anywhere else: **before** the first block whose middle is below the pointer (null = the end of the page) –
 *   the insertion line, as for any block. So a sub-page's upper and lower quarter still just reorder.
 */
import { EDGE_SHARE } from './treeDrop';

/** The page's other blocks, top to bottom (the dragged ones left out), in one coordinate space. */
export type BlockBox = { id: string; y: number; h: number; page: boolean };

export type BlockDrop = { kind: 'into'; id: string } | { kind: 'before'; id: string | null };

export function blockDropAt(boxes: BlockBox[], y: number, accepts: (id: string) => boolean = () => true): BlockDrop {
  const over = boxes.find((b) => y >= b.y && y < b.y + b.h);
  if (over?.page && y >= over.y + over.h * EDGE_SHARE && y < over.y + over.h * (1 - EDGE_SHARE) && accepts(over.id)) {
    return { kind: 'into', id: over.id };
  }
  const before = boxes.find((b) => b.y + b.h / 2 > y);
  return { kind: 'before', id: before?.id ?? null };
}
