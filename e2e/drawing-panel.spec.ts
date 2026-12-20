import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** 终端示例页「画线」面板接入库侧 16 个工具：旧 4 个入口不变，更多工具可武装 / Esc 退出。 */
const PAGE = '/examples/terminal.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__page, null, { timeout: 20_000 });
  await page.click('#btn-toggle');
  await page.waitForTimeout(150);
}

async function openDrawings(page: Page) {
  await page.click('.ice-toolbar [data-item="drawings"] .ice-toolbar-btn');
  await page.waitForSelector('.ice-toolbar [data-item="drawings"] .ice-toolbar-panel');
}

test.describe('画线面板（新工具接线）', () => {
  test('面板列出库侧新工具；点击 fib 武装，Esc 退出', async ({ page }) => {
    await open(page);
    await openDrawings(page);
    const panel = page.locator('.ice-toolbar [data-item="drawings"] .ice-toolbar-panel');
    for (const kind of ['ray', 'channel', 'fib', 'fib_ext', 'measure', 'position', 'text']) {
      expect(await panel.locator(`[data-tool="${kind}"]`).count()).toBe(1);
    }
    // 旧入口仍在
    expect(await panel.locator('[data-tool="trend"]').count()).toBe(1);
    expect(await panel.locator('[data-tool="hline"]').count()).toBe(1);

    await panel.locator('[data-tool="fib"]').click();
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => (window as any).__page.drawing.mode())).toBe('fib');
    expect(await page.locator('#s-hint').textContent()).toContain('2 下');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => (window as any).__page.drawing.mode())).toBeNull();
  });

  test('三点工具 position：提示 3 下；通过 API 添加后 lines 数量更新', async ({ page }) => {
    await open(page);
    await openDrawings(page);
    await page.locator('[data-tool="position"]').click();
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => (window as any).__page.drawing.mode())).toBe('position');
    expect(await page.locator('#s-hint').textContent()).toContain('3 下');
    await page.keyboard.press('Escape');
    const count = await page.evaluate(() => {
      const pg = (window as any).__page;
      pg.drawing.add({ kind: 'position', points: [{ x: pg.keyOf(Date.now()), y: 42000 }, { x: pg.keyOf(Date.now() - 300000), y: 41000 }, { x: pg.keyOf(Date.now() + 300000), y: 43000 }] });
      return pg.drawing.list().length;
    });
    expect(count).toBe(1);
  });
});
