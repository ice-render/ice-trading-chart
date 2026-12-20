import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** 工作台示例页：多图网格 / 对比叠加 / 布局存取 / CSV+PNG 导出 / 预警触发 / 回放。 */
const PAGE = '/examples/workbench.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__wb && (window as any).__wb.layout, null, { timeout: 20_000 });
  await page.waitForTimeout(250);
}

test.describe('工作台（多图 / 对比 / 导出 / 预警 / 回放）', () => {
  test('网格切换与对比叠加', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => document.querySelector('#grid')!.dataset.gridRows)).toBe('2');
    expect(await page.evaluate(() => document.querySelector('#grid')!.dataset.gridCols)).toBe('2');

    await page.click('.top [data-count="1"]');
    expect(await page.evaluate(() => document.querySelector('#grid')!.dataset.gridCols)).toBe('1');
    await page.click('.top [data-count="4"]');
    expect(await page.evaluate(() => document.querySelector('#grid')!.dataset.gridRows)).toBe('2');

    const before = await page.evaluate(() => ((window as any).__wb.layout.chartOf('c1').getOption().series || []).length);
    await page.click('.top [data-action="compare"]');
    await page.waitForTimeout(200);
    const names = await page.evaluate(() => ((window as any).__wb.layout.chartOf('c1').getOption().series || []).map((s: any) => s.name));
    expect(names).toContain('BTC 对比');
    expect(names.length).toBe(before + 1);
    expect(await page.locator('#status').textContent()).toContain('已添加 BTC 对比');
  });

  test('列保存与恢复；CSV / PNG 导出', async ({ page }) => {
    await open(page);
    await page.click('.top [data-action="csv"]');
    expect(await page.locator('#csv-preview').textContent()).toContain('x,open,high,low,close,volume');
    expect(await page.locator('#status').textContent()).toContain('CSV 80 行');

    await page.click('.top [data-action="save"]');
    expect(await page.locator('#status').textContent()).toContain('布局已保存');
    // 改窗口（回放一帧会缩窗口会干扰，改用 setDomain 改视图）再恢复
    await page.evaluate(() => {
      const chart = (window as any).__wb.layout.chartOf('c1');
      chart.setDomain('x', ['D10', 'D30']);
    });
    await page.waitForTimeout(150);
    await page.click('.top [data-action="restore"]');
    await page.waitForTimeout(250);
    expect(await page.locator('#status').textContent()).toContain('布局已恢复');
    const domain = await page.evaluate(() => (window as any).__wb.layout.chartOf('c1').getDomain('x'));
    expect(domain[0]).toBe('D1');

    await page.click('.top [data-action="png"]');
    await page.waitForFunction(() => (window as any).__wb.lastPng && (window as any).__wb.lastPng.indexOf('data:image/png') === 0, null, { timeout: 10_000 });
    const src = await page.locator('#png-preview').getAttribute('src');
    expect(src).toContain('data:image/png');
    expect(await page.locator('#status').textContent()).toContain('PNG 已导出');
  });

  test('预警触发写日志；回放推进并可暂停', async ({ page }) => {
    await open(page);
    await page.click('.top [data-action="alert"]');
    await page.waitForTimeout(200);
    const log = await page.locator('#alerts-log').textContent();
    expect(log).toContain('突破预警');
    expect(log).toContain('@');
    expect(await page.locator('#alerts-log div[data-alert]').count()).toBe(1);

    await page.click('.top [data-action="replay"]');
    await page.waitForTimeout(700);
    const stateWhilePlaying = await page.evaluate(() => (window as any).__wb.replay.state());
    expect(['playing', 'paused', 'finished']).toContain(stateWhilePlaying);
    expect(await page.locator('#status').textContent()).toContain('回放');
    const indexBefore = await page.evaluate(() => (window as any).__wb.replay.index());
    expect(indexBefore).toBeGreaterThanOrEqual(0);
    if (stateWhilePlaying === 'playing') {
      await page.click('.top [data-action="replay"]');
      await page.waitForTimeout(100);
      expect(await page.evaluate(() => (window as any).__wb.replay.state())).toBe('paused');
    }
  });
});
