import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const PAGE = '/examples/terminal.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__page, null, { timeout: 20_000 });
  await page.click('#btn-toggle');
  await page.waitForTimeout(150);
}

async function pickType(page: Page, type: string) {
  await page.click('.ice-toolbar [data-item="type"] .ice-toolbar-btn');
  await page.click(`.ice-toolbar [data-item="type"] .ice-toolbar-panel [data-type="${type}"]`);
  await page.waitForTimeout(450);
}

const priceSeries = (page: Page) =>
  page.evaluate(() => {
    const series = ((window as any).__page.stack.chartOf('price').option.series as any[]).map((s: any) => ({
      type: s.type,
      name: s.name,
      o: s.data && s.data[0] ? s.data[0].o : undefined,
    }));
    return series;
  });

test.describe('图表类型注册表（终端示例页）', () => {
  test('美国线 / 收盘线 / 柱状 切换写到主系列类型', async ({ page }) => {
    await open(page);
    await pickType(page, 'ohlc');
    expect((await priceSeries(page))[0].type).toBe('ohlc_bars');
    await pickType(page, 'hlc');
    expect((await priceSeries(page))[0].type).toBe('hlc_bars');
    await pickType(page, 'columns');
    expect((await priceSeries(page))[0].type).toBe('columns');
    await pickType(page, 'step');
    expect((await priceSeries(page))[0].type).toBe('step_line');
    await pickType(page, 'baseline');
    expect((await priceSeries(page))[0].type).toBe('baseline');
    await pickType(page, 'hlc_area');
    expect((await priceSeries(page))[0].type).toBe('hlc_area');
  });

  test('Heikin Ashi 派生数据仍保持 candlestick；带标记折线多一条散点', async ({ page }) => {
    await open(page);
    const before = await priceSeries(page);
    await pickType(page, 'heikin');
    const after = await priceSeries(page);
    expect(after[0].type).toBe('candlestick');
    expect(after[0].name).toBe(before[0].name);
    // HA 的首根开盘 = (o+c)/2，与原 K 线的 o 不同（原数据 o !== c）
    expect(after[0].o).not.toBe(before[0].o);

    await pickType(page, 'line_markers');
    const markers = await priceSeries(page);
    expect(markers[0].type).toBe('line');
    expect(markers.some((one) => one.type === 'scatter')).toBe(true);
  });
});
