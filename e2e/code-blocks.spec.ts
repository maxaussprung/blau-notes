import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

/** [type, text, lang] of the last block on the open page (from the store). */
const lastCode = (page: Page) =>
  page.evaluate(() => {
    const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    const store = (globalThis as any).__notesDev.store;
    const rows = Object.values(store.getTable('blocks')) as { pageId: string; trashedAt: number; order: number; type: string; text: string; lang?: string }[];
    const b = rows.filter((r) => r.pageId === pageId && !r.trashedAt).sort((x, y) => x.order - y.order).pop()!;
    return [b.type, b.text, b.lang ?? ''];
  });

/** The light theme's keyword colour (src/ui/theme.ts syntax.keyword). */
const KEYWORD = 'rgb(161, 48, 159)';

/** A new code block at the end of the page, focused (``` turns the empty block into code). */
async function newCodeBlock(page: Page) {
  await addBlock(page);
  await page.keyboard.type('```');
  await expect.poll(() => lastCode(page)).toEqual(['code', '', '']);
}

test('pick a language with the mouse: stored, highlighted while typing and after', async ({ page }) => {
  await newCodeBlock(page);
  await page.getByRole('button', { name: 'Language: Plain text' }).click();
  await page.getByRole('menuitem', { name: 'TypeScript' }).click();
  await expect.poll(() => lastCode(page)).toEqual(['code', '', 'ts']);
  // The code kept the keyboard focus.
  await expect(page.locator('textarea:focus')).toHaveCount(1);
  await page.keyboard.type('const n: number = 42; // answer');
  await expect.poll(() => lastCode(page)).toEqual(['code', 'const n: number = 42; // answer', 'ts']);

  // While editing: the coloured mirror under the field, the field's own text transparent with a visible caret.
  const field = page.locator('textarea:focus');
  await expect(field).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await expect(field).not.toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)');
  await expect(page.getByText('const', { exact: true }).last()).toHaveCSS('color', KEYWORD);

  // Not editing: the block itself is highlighted.
  await page.keyboard.press('Escape');
  await expect(page.locator('textarea[data-codeinput]')).toHaveCount(0);
  await expect(page.getByText('const', { exact: true }).last()).toHaveCSS('color', KEYWORD);
  await expect(page.getByText('// answer', { exact: true })).toHaveCSS('color', 'rgb(108, 107, 104)');
});

test('the coloured letters sit exactly under the field’s own (long wrapped lines, tabs, emoji)', async ({ page }) => {
  await newCodeBlock(page);
  await page.getByRole('button', { name: 'Language: Plain text' }).click();
  await page.getByRole('menuitem', { name: 'JavaScript' }).click();
  const code =
    'function greet(name) {\n\treturn `Hello ${name}! 👋🏽 A very long line that keeps going and going until it has to wrap around near the edge`; // 🎉\n\t\tconst x = 42; /* tab\there */\n}\nconst wrapped = aVeryLongNameWithoutAnySpacesThatMustBreakInTheMiddleOfTheWordBecauseItIsMuchTooLongForOneLine(1);';
  await page.locator('textarea:focus').fill(code);
  await expect.poll(() => lastCode(page)).toEqual(['code', code, 'js']);
  const field = page.locator('textarea:focus');
  const mirror = field.locator('xpath=preceding-sibling::*[1]');
  await expect(mirror).toHaveText(code);
  const box = (await field.boundingBox())!;
  expect(await mirror.boundingBox()).toEqual(box);
  // Draw both in one colour, one at a time: the pictures must match.
  await page.addStyleTag({ content: '[data-caret-off] { caret-color: transparent !important; }' });
  await field.evaluate((el) => el.setAttribute('data-caret-off', ''));
  const shot = async (fieldShows: boolean) => {
    await field.evaluate((el: HTMLTextAreaElement, on) => el.style.setProperty('color', on ? '#000' : 'transparent', 'important'), fieldShows);
    await mirror.evaluate((el: HTMLElement, on) => {
      el.style.setProperty('visibility', on ? 'hidden' : 'visible');
      for (const s of [el, ...el.querySelectorAll<HTMLElement>('*')]) s.style.setProperty('color', '#000', 'important');
    }, fieldShows);
    return page.screenshot({ clip: box });
  };
  const fromMirror = (await shot(false)).toString('base64');
  const fromField = (await shot(true)).toString('base64');
  // Pixels that differ a lot: a letter one pixel off makes thousands; the field and the mirror only differ in
  // anti-aliasing (a few hundred pixels, slightly).
  const far = await page.evaluate(async ([a, b]) => {
    const pixels = async (b64: string) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, img.width, img.height).data;
    };
    const [x, y] = [await pixels(a), await pixels(b)];
    let n = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])) > 128) n++;
    return n;
  }, [fromMirror, fromField]);
  expect(far).toBe(0);
});

test('pick a language with the keyboard: block menu → Language…, arrows, Enter; focus stays in the code', async ({ page }) => {
  await newCodeBlock(page);
  await page.keyboard.type('int x = 1;');
  await page.keyboard.press('ControlOrMeta+.');
  await page.getByRole('menuitem', { name: /^Language…/ }).press('Enter');
  const menu = page.getByRole('menu', { name: 'Language' });
  await expect(menu).toBeVisible();
  await expect(page.locator('textarea:focus')).toHaveCount(1);
  await page.keyboard.press('End'); // SQL is the last entry, Java the one above it
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect.poll(() => lastCode(page)).toEqual(['code', 'int x = 1;', 'java']);
  await expect(page.locator('textarea:focus')).toHaveValue('int x = 1;'); // Enter didn't reach the code

  // Esc closes the dropdown without a change, and without leaving the code.
  await page.getByRole('button', { name: 'Language: Java', exact: true }).click();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('textarea:focus')).toHaveCount(1);
  await expect.poll(() => lastCode(page)).toEqual(['code', 'int x = 1;', 'java']);

  // Undo takes the language change back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lastCode(page)).toEqual(['code', 'int x = 1;', '']);
});

test('```java then a space makes a Java code block; the language survives a reload', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('```java ');
  await expect.poll(() => lastCode(page)).toEqual(['code', '', 'java']);
  await page.keyboard.type('class A {}');
  await expect.poll(() => lastCode(page)).toEqual(['code', 'class A {}', 'java']);
  // An unknown name after ``` stays code text, as before.
  await addBlock(page);
  await page.keyboard.type('```python\n');
  await expect.poll(() => lastCode(page)).toEqual(['code', 'python\n', '']);

  await page.waitForTimeout(800); // saved (IndexedDB, debounced)
  await page.reload();
  await expect(page.getByText('class', { exact: true })).toHaveCSS('color', KEYWORD);
  // Desktop: the label shows on hover (and while editing) only.
  const label = page.getByRole('button', { name: 'Language: Java', exact: true });
  await expect(label).toHaveCSS('opacity', '0');
  await page.getByText('class', { exact: true }).hover();
  await expect(label).toHaveCSS('opacity', '1');
});

test('SQL: last in the dropdown, keywords highlighted in any case; ```sql makes an SQL block', async ({ page }) => {
  await newCodeBlock(page);
  await page.getByRole('button', { name: 'Language: Plain text' }).click();
  const items = page.getByRole('menu', { name: 'Language' }).getByRole('menuitem');
  await expect(items.last()).toHaveText(/SQL/);
  await page.getByRole('menuitem', { name: 'SQL', exact: true }).click();
  await expect.poll(() => lastCode(page)).toEqual(['code', '', 'sql']);
  await expect(page.getByRole('button', { name: 'Language: SQL', exact: true })).toBeVisible();
  await page.keyboard.type("select ORDER_ID From orders WHERE note = 'it''s' -- done");
  await page.keyboard.press('Escape');
  await expect(page.locator('textarea[data-codeinput]')).toHaveCount(0);
  await expect(page.getByText('select', { exact: true }).last()).toHaveCSS('color', KEYWORD);
  await expect(page.getByText('From', { exact: true }).last()).toHaveCSS('color', KEYWORD);
  await expect(page.getByText('-- done', { exact: true })).toHaveCSS('color', 'rgb(108, 107, 104)');
  // ORDER_ID is a name: no ORDER run split off it.
  await expect(page.getByText('ORDER', { exact: true })).toHaveCount(0);

  await addBlock(page);
  await page.keyboard.type('```sql ');
  await expect.poll(() => lastCode(page)).toEqual(['code', '', 'sql']);
  await page.keyboard.type('SELECT 1');
  await expect(page.getByText('SELECT', { exact: true }).last()).toHaveCSS('color', KEYWORD);
});

test('copying a code block gives a ```ts fence and a language-ts class', async ({ page }) => {
  await newCodeBlock(page);
  await page.getByRole('button', { name: 'Language: Plain text' }).click();
  await page.getByRole('menuitem', { name: 'TypeScript' }).click();
  await page.keyboard.type('let a = 1;');
  await page.keyboard.press('Escape'); // selects the block
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => {
    const dt = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    return [dt.getData('text/plain'), dt.getData('text/html')];
  });
  expect(copied[0]).toBe('```ts\nlet a = 1;\n```');
  expect(copied[1]).toContain('<pre><code class="language-ts">let a = 1;</code></pre>');
});

test('a code block has the same space above and below its code', async ({ page }) => {
  await newCodeBlock(page);
  await page.keyboard.type('const hello = "world";');
  await page.keyboard.press('Escape');
  const gaps = await page.getByText('hello', { exact: false }).last().evaluate((el) => {
    let box: HTMLElement | null = el as HTMLElement;
    while (box && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') box = box.parentElement;
    const b = box!.getBoundingClientRect();
    // The code's text: the outermost element inside the box that holds it.
    let text = el as HTMLElement;
    while (text.parentElement && text.parentElement !== box) text = text.parentElement;
    const r = text.getBoundingClientRect();
    return { top: Math.round(r.top - b.top), bottom: Math.round(b.bottom - r.bottom) };
  });
  expect(Math.abs(gaps.top - gaps.bottom)).toBeLessThanOrEqual(1);
});
