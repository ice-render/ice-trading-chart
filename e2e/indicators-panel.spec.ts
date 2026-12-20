import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * 终端示例页的「指标」面板已接入指标控制器：
 * 原有 3 个叠加 + MACD/RSI 保留原样，新增 18 个指标（`data-ind` 叠加 / `data-study` 副图）可开关，
 * 开关状态同时反映到图表 series、副图 option 与图例。
 */
const PAGE = '/examples/terminal.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__page, null, { timeout: 20_000 });
  // 停掉推流：量的是开关后的静态结果，不等行情刷新
  await page.click('#btn-toggle');
  await page.waitForTimeout(200);
}

async function openIndicators(page: Page) {
  await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-btn');
  await page.waitForSelector('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel');
}

test.describe('指标面板（控制器接入）', () => {
  test('主图叠加：WMA 开 / 关（series 与图例跟着变）', async ({ page }) => {
    await open(page);
    const names = () =>
      page.evaluate(() =>
        ((window as any).__page.stack.chartOf('price').option.series as any[]).map((s: any) => s.name)
      );
    const legend = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('.pane-title.legend[data-pane="price"] .item')).map((n) => n.textContent || '')
      );

    const before = await names();
    expect(before.some((n) => String(n).startsWith('WMA'))).toBe(false);

    await openIndicators(page);
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-ind="wma"]');
    await page.waitForTimeout(400);
    const on = await names();
    expect(on).toContain('WMA(20)');
    const legendOn = await legend();
    expect(legendOn.some((text) => text.includes('WMA(20)'))).toBe(true);
    // 面板行仍是打开状态（多选：勾完不关）
    expect(await page.locator('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel').count()).toBe(1);

    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-ind="wma"]');
    await page.waitForTimeout(400);
    const off = await names();
    expect(off.some((n) => String(n).startsWith('WMA'))).toBe(false);
    expect((await legend()).some((text) => text.includes('WMA(20)'))).toBe(false);
  });

  test('副图指标：KDJ 与 MACD 并存，关掉 KDJ 后回到纯 MACD', async ({ page }) => {
    await open(page);
    const paneNames = () =>
      page.evaluate(() =>
        ((window as any).__page.stack.chartOf('indicator').option.series as any[]).map((s: any) => s.name)
      );
    const paneLegend = () =>
      page.evaluate(() => document.querySelector('.pane-title[data-pane="indicator"]')?.textContent || '');

    expect(await paneNames()).toEqual(expect.arrayContaining(['MACD', 'DIF', 'DEA']));
    expect(await paneLegend()).toContain('MACD');

    await openIndicators(page);
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-study="kdj"]');
    await page.waitForTimeout(400);

    const withKdj = await paneNames();
    expect(withKdj).toEqual(expect.arrayContaining(['MACD', 'K(9)', 'D(9)', 'J(9)']));
    const legend = await paneLegend();
    expect(legend).toContain('KDJ');
    expect(legend).toContain('K(9)');

    // 再点一次关掉 KDJ
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-study="kdj"]');
    await page.waitForTimeout(400);
    const without = await paneNames();
    expect(without.some((n) => String(n).includes('(9)'))).toBe(false);
    expect(without).toEqual(expect.arrayContaining(['MACD', 'DIF', 'DEA']));
    expect(await paneLegend()).toContain('MACD');
  });

  test('原有的 MACD / RSI 单选语义不变', async ({ page }) => {
    await open(page);
    await openIndicators(page);
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-pane="rsi"]');
    await page.waitForTimeout(400);
    const series = await page.evaluate(() =>
      ((window as any).__page.stack.chartOf('indicator').option.series as any[]).map((s: any) => s.name)
    );
    expect(series.some((n) => String(n).startsWith('RSI(14)'))).toBe(true);
    expect(series).not.toContain('MACD');
    expect(await page.evaluate(() => (window as any).__page.paneKind)).toBe('rsi');
    expect(await page.evaluate(() => document.querySelector('.pane-title[data-pane="indicator"]')?.textContent || '')).toContain(
      'RSI'
    );
  });
});
