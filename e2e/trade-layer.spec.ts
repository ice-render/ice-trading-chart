import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** 终端示例页：下单 / 改单 / 撤单 / 持仓线统一走库侧 BrokerAdapter + createTradeLayer。 */
const PAGE = '/examples/terminal.html';

async function open(page: Page) {
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).__page && (window as any).__page.tradeLayer, null, { timeout: 20_000 });
  await page.click('#btn-toggle');
  await page.waitForTimeout(200);
}

test.describe('交易层接线（终端示例页）', () => {
  test('限价下单 → 订单线出现；adapter 改单更新价格；撤单移除线', async ({ page }) => {
    await open(page);
    const price = await page.evaluate(() => {
      const pg = (window as any).__page;
      const p = Math.round((pg.price - 50) * 2) / 2;
      (document.getElementById('o-price') as HTMLInputElement).value = String(p);
      (document.getElementById('o-size') as HTMLInputElement).value = '0.5';
      return p;
    });
    await page.click('#o-buy');
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => {
      const pg = (window as any).__page;
      return {
        orders: pg.orders.length,
        id: pg.orders[0]?.id,
        lines: pg.tradeLayer.lines(),
        domLines: document.querySelectorAll('.ice-trade-line.ice-trade-order').length,
      };
    });
    expect(after.orders).toBe(1);
    expect(after.domLines).toBeGreaterThanOrEqual(1);
    expect(after.lines.some((l: any) => l.kind === 'order' && l.label.indexOf('买') >= 0)).toBe(true);
    expect(after.lines.find((l: any) => l.kind === 'order').price).toBeCloseTo(price, 4);

    // 走适配器改单（交易层拖线回调的同一入口）
    const newPrice = price + 10;
    const modified = await page.evaluate(({ id, next }) => {
      const pg = (window as any).__page;
      pg.brokerAdapter.modifyOrder(id, { price: next });
      return { price: pg.orders[0].price, lines: pg.tradeLayer.lines() };
    }, { id: after.id, next: newPrice });
    expect(modified.price).toBe(newPrice);
    expect(modified.lines.find((l: any) => l.kind === 'order').price).toBeCloseTo(newPrice, 4);

    // 委托表里点撤单（先切到「当前委托」页签）
    await page.click('#bottom-tabs [data-tab="orders"]');
    await page.waitForTimeout(150);
    await page.click(`#orders [data-cancel="${after.id}"]`);
    await page.waitForTimeout(250);
    const cancelled = await page.evaluate(() => {
      const pg = (window as any).__page;
      return { orders: pg.orders.length, domLines: document.querySelectorAll('.ice-trade-line.ice-trade-order').length };
    });
    expect(cancelled.orders).toBe(0);
    expect(cancelled.domLines).toBe(0);
  });

  test('市价下单 → 持仓线出现；平仓后持仓线消失', async ({ page }) => {
    await open(page);
    await page.click('#order-tabs [data-type="market"]');
    await page.evaluate(() => {
      (document.getElementById('o-size') as HTMLInputElement).value = '0.25';
    });
    await page.click('#o-sell');
    await page.waitForTimeout(300);
    const pos = await page.evaluate(() => {
      const pg = (window as any).__page;
      return {
        position: pg.position,
        lines: pg.tradeLayer.lines().map((l: any) => l.kind),
        domLines: document.querySelectorAll('.ice-trade-line.ice-trade-position').length,
      };
    });
    expect(pos.position?.side).toBe('short');
    expect(pos.lines).toContain('position');
    expect(pos.domLines).toBeGreaterThanOrEqual(1);

    // 再买回平仓（减仓/反向平仓 → 清空持仓）
    await page.click('#order-tabs [data-type="market"]');
    await page.evaluate(() => {
      (document.getElementById('o-size') as HTMLInputElement).value = '0.25';
    });
    await page.click('#o-buy');
    await page.waitForTimeout(300);
    const closed = await page.evaluate(() => {
      const pg = (window as any).__page;
      return {
        position: pg.position,
        domLines: document.querySelectorAll('.ice-trade-line.ice-trade-position').length,
      };
    });
    expect(closed.position).toBeNull();
    expect(closed.domLines).toBe(0);
  });
});
