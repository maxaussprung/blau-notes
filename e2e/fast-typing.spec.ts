import { expect, test } from '@playwright/test';
import { addBlock, blockTexts, lastBlocks, openWelcomePage } from './helpers';

// Typing without pauses: Enter splits the block and moves the caret to the new block; keys typed
// right after it (and right after a click into a block) must all land, in order, in the right block.
// (On the phone the keyboard hands over between two native fields with a lag; keys typed meanwhile are
// forwarded – see forwardChange in src/editor/keys.ts, tested by `npm run test:keys`.)

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

const WORDS = ['abc', 'defghij', 'klm', 'nopqrs', 'tuv', 'wxyz', 'ABC', 'DEFG', 'hij', 'KLMNOP'];

async function typeWithEnters(page: import('@playwright/test').Page) {
  for (let i = 0; i < WORDS.length; i++) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(WORDS[i]);
  }
}

test('keys typed right after Enter land in the new block, in order', async ({ page }) => {
  await addBlock(page);
  await typeWithEnters(page);
  await expect.poll(lastBlocks(page, WORDS.length)).toEqual(WORDS);
});

test('keys typed right after Enter survive a slow CPU', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await addBlock(page);
  await typeWithEnters(page);
  await expect.poll(lastBlocks(page, WORDS.length)).toEqual(WORDS);
});

test('Enter and the next keys in one burst (raw key events, no waiting in between)', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await addBlock(page);
  const key = (k: string, text?: string) => {
    const code = k === 'Enter' ? 'Enter' : `Key${k.toUpperCase()}`;
    const vk = k === 'Enter' ? 13 : k.toUpperCase().charCodeAt(0);
    return [
      cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, unmodifiedText: text, windowsVirtualKeyCode: vk }),
      cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }),
    ];
  };
  // All events queued at once (not awaited one by one).
  const sends: Promise<unknown>[] = [];
  for (let i = 0; i < WORDS.length; i++) {
    if (i) sends.push(...key('Enter', '\r'));
    for (const ch of WORDS[i]) sends.push(...key(ch, ch));
  }
  await Promise.all(sends);
  await expect.poll(lastBlocks(page, WORDS.length)).toEqual(WORDS);
});

test('keys typed right after a click into a block land at its end, in order', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const original = await blockTexts(page);
  const target = 'Checkboxes stay on their page';
  await page.getByText(target).click();
  await page.keyboard.type(' quickly typed');
  await expect.poll(() => blockTexts(page)).toEqual(original.map((t) => (t === target ? target + ' quickly typed' : t)));
});
