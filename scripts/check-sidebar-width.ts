/**
 * Sidebar width checks (src/lib/sidebarWidth.ts): stored or dragged widths are clamped to the minimum, the maximum
 * and the room the page keeps in the window; arrow keys, Home and End step within the same bounds.
 *
 *   npm run test:sidebarwidth
 */
import {
  clampSidebarWidth,
  keyedSidebarWidth,
  maxSidebarWidth,
  PAGE_MIN,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
} from '@/lib/sidebarWidth';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails++;
    console.log(`✗ ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
  } else console.log(`✓ ${name}`);
};

const W = 1280;
eq('nothing stored: the default', clampSidebarWidth(undefined, W), SIDEBAR_DEFAULT);
eq('not a number: the default', clampSidebarWidth('300', W), SIDEBAR_DEFAULT);
eq('NaN: the default', clampSidebarWidth(NaN, W), SIDEBAR_DEFAULT);
eq('a width in range stays', clampSidebarWidth(333, W), 333);
eq('rounded to whole pixels', clampSidebarWidth(300.6, W), 301);
eq('below the minimum: the minimum', clampSidebarWidth(50, W), SIDEBAR_MIN);
eq('above the maximum: the maximum', clampSidebarWidth(2000, W), SIDEBAR_MAX);
eq('the default fits the narrowest wide window', clampSidebarWidth(SIDEBAR_DEFAULT, 860), SIDEBAR_DEFAULT);
eq('the minimum fits the narrowest wide window with the page room', SIDEBAR_MIN + PAGE_MIN <= 860, true);

eq('wide window: the maximum', maxSidebarWidth(2000), SIDEBAR_MAX);
eq('narrower window: the page keeps its room', maxSidebarWidth(900), 900 - PAGE_MIN);
eq('very narrow window: never below the minimum', maxSidebarWidth(500), SIDEBAR_MIN);
eq('a narrow window clamps a wide choice', clampSidebarWidth(480, 900), 340);

eq('ArrowRight: one step wider', keyedSidebarWidth(260, 'ArrowRight', false, W), 276);
eq('ArrowLeft: one step narrower', keyedSidebarWidth(260, 'ArrowLeft', false, W), 244);
eq('Shift+ArrowRight: a big step', keyedSidebarWidth(260, 'ArrowRight', true, W), 324);
eq('Shift+ArrowLeft stops at the minimum', keyedSidebarWidth(220, 'ArrowLeft', true, W), SIDEBAR_MIN);
eq('ArrowRight stops at the window maximum', keyedSidebarWidth(330, 'ArrowRight', true, 900), 340);
eq('Home: the minimum', keyedSidebarWidth(300, 'Home', false, W), SIDEBAR_MIN);
eq('End: the maximum', keyedSidebarWidth(300, 'End', false, W), SIDEBAR_MAX);
eq('End in a narrower window: its maximum', keyedSidebarWidth(300, 'End', false, 900), 340);
eq('other keys do nothing', keyedSidebarWidth(300, 'Enter', false, W), undefined);

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nAll sidebar width checks passed');
