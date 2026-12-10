/**
 * Where a floating dropdown goes (src/lib/floatFrame.ts, used by src/editor/Floating.tsx): under its block, above it
 * when there is more room there, capped to the visible page – and, while it is first measured and once it is shown,
 * one real native view, so the link menu's search field keeps the focus on iOS (it lost it at once, which closed the
 * menu as soon as the link button was tapped).
 *
 *   npm run test:floatframe
 */
import { type Box, EDGE, floatFrame, GAP, MIN_HEIGHT } from '@/lib/floatFrame';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};

// A block 24 pt high at y 100 on a page whose visible part is 0…500 (the keyboard covers the rest).
const box: Box = { ax: 18, ay: 100, aw: 340, ah: 24, top: 0, bottom: 500, hostW: 376, hostH: 2000 };

{
  const first = floatFrame(null, 0, { width: 300 });
  const unmeasured = floatFrame(box, 0, {});
  const down = floatFrame(box, 200, {});
  const up = floatFrame({ ...box, ay: 420 }, 200, {});
  eq('first frame: hidden while it is measured', [first.state, first.style.opacity, first.pointerEvents, first.maxHeight], ['measuring', 0, 'none', undefined]);
  eq('first frame: also before the menu has a height', unmeasured.state, 'measuring');
  eq('the wrapper is a real view whether hidden or shown (iOS keeps the search field focused)',
    [first, unmeasured, down, up].map((f) => f.collapsable), [false, false, false, false]);
  eq('shown: under the block, taps go through around it', [down.state, down.style.top, down.pointerEvents], ['down', 100 + 24 + GAP, 'box-none']);
  eq('shown: capped to the room below', down.maxHeight, 500 - 124 - GAP - EDGE);
  eq('no room below: above the block', [up.state, up.style.bottom, up.maxHeight], ['up', 2000 - 420 + GAP, 420 - GAP - EDGE]);
  eq('never squeezed below the minimum', floatFrame({ ...box, ay: 470, top: 440 }, 200, {}).maxHeight, MIN_HEIGHT);
}
{
  eq('left edge plus the indent', floatFrame(box, 50, { dx: 26 }).style.left, 44);
  eq('kept inside the page when wide', floatFrame({ ...box, ax: 200 }, 50, { width: 300 }).style.left, 76);
  eq('hangs from the right edge', floatFrame(box, 50, { align: 'right' }).style.right, 376 - 358);
  eq('no wider than the page', floatFrame(box, 50, { width: 500 }).style.width, 376);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
