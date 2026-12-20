import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** 终端示例页价格轴：真百分比 / 指数 100 / 倒置（内核 TransformScale / invert 接线）。 */
const PAGE = '/examples/terminal.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__page, null, { timeout: 20_000 });
  await page.click('#btn-toggle');
  await page.waitForTimeout(200);
}

async function rulerPoint(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const chart = pg.stack.chartOf('price');
    const canvas = chart.ice.canvasEl;
    const rect = canvas.getBoundingClientRect();
    const plot = chart.layout.plot;
    return { x: rect.left + plot.x + plot.width + 12, y: rect.top + plot.y + plot.height / 2 };
  });
}

async function pickScale(page: Page, mode: string) {
  const at = await rulerPoint(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.waitForTimeout(150);
  await page.click(`#ctx-menu [data-scale="${mode}"]`);
  await page.waitForTimeout(450);
}

const axisState = (page: Page) =>
  page.evaluate(() => {
    const chart = (window as any).__page.stack.chartOf('price');
    const axis = chart.getOption().yAxis;
    const ticks = Array.from(document.querySelectorAll('.ice-shell-layer, canvas')).length; // 占位
    const labels = [];
    const scale = chart.norm.yAxes[0].scale;
    for (const v of scale.ticks(8)) labels.push(chart.formatAxisValue('y', v));
    return { type: axis.type || 'linear', invert: !!axis.invert, baseValue: axis.baseValue, labels };
  });

test.describe('价格轴比例尺（内核扩展）', () => {
  test('真百分比：type=percent、baseValue=可见首根收盘、刻度是整齐百分比', async ({ page }) => {
    await open(page);
    await pickScale(page, 'percent');
    const state = await axisState(page);
    expect(state.type).toBe('percent');
    expect(state.baseValue).toBeGreaterThan(0);
    expect(state.labels.length).toBeGreaterThanOrEqual(3);
    for (const label of state.labels) expect(label.trim()).toMatch(/^[+-]?\d+\.\d{2}%$/);
    // 至少有一个刻度正好落在 0.00%（基期）附近（真刻度 vs 仅标签口径的区别：刻度值在百分比空间取整）
    const pcts = state.labels.map((text) => parseFloat(String(text).replace('%', '')));
    expect(pcts.some((p) => Math.abs(p) < 1e-6 || Math.abs(Math.abs(p) % 1) < 1e-6 || Math.abs(Math.abs(p) % 0.5) < 1e-6)).toBe(true);
  });

  test('指数 100 与倒置：type=indexed / invert 在 option 里生效且可取消', async ({ page }) => {
    await open(page);
    await pickScale(page, 'indexed');
    const indexed = await axisState(page);
    expect(indexed.type).toBe('indexed');
    expect(indexed.baseValue).toBeGreaterThan(0);
    expect(indexed.labels.every((label) => /^\d+\.\d{2}$/.test(String(label).trim()))).toBe(true);

    await pickScale(page, 'linear');
    await pickScale(page, 'invert');
    expect((await axisState(page)).invert).toBe(true);
    expect(await page.locator('#s-hint').textContent()).toContain('倒置');
    await pickScale(page, 'invert');
    expect((await axisState(page)).invert).toBe(false);
  });
});
