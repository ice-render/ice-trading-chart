import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * K 线终端示例页：平移（含「未来空位」）与光标。
 *
 * 三条判据都直接量**行为**，不量实现：
 * 1. 光标**按住主键才**变小手（悬停不给）；
 * 2. 视窗停在最新 K 上时，向左拖依然有效 —— 右侧是「未来空位」，
 *    拖过去应该看到空白，且**跨度不变**（是平移，不是缩放）；
 * 3. 拖到未来深处时三块 pane 仍然**同窗**，且都真的什么都没画（像素为 0）。
 *    这一条照的是两个真踩过的坑：副图的类目比别人短 → 联动窗口在它那儿解析不出来
 *    （要么被拉成整幅、要么停在老窗口上，三块图错位）；渲染窗口里一根真实 K 都没有 →
 *    量程失去依据（价格轴掉到 `[-148, 451]`）。
 */
const PAGE = '/examples/terminal.html';

/**
 * 库的工具条（`.ice-toolbar`）上打开某一项的面板 / 点里面的一行。
 *
 * 工具条本体归库（`src/toolbar.ts`），页面只提供面板**内容** —— 所以选择器是
 * 「某一项（`data-item`）+ 面板里的某一行」，与内置项同一套 `data-*`。
 */
async function openToolbarMenu(page: Page, item: string) {
  await page.click(`.ice-toolbar [data-item="${item}"] .ice-toolbar-btn`);
  await page.waitForTimeout(120);
}

async function pickToolbar(page: Page, item: string, attr: string, value: string) {
  await openToolbarMenu(page, item);
  await page.click(`.ice-toolbar [data-item="${item}"] .ice-toolbar-panel [${attr}="${value}"]`);
}

/** 类目/量程 + 可见窗口里真实 K 的根数。 */
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const panes: Record<string, { n: number; first: string; last: string; y: number[] }> = {};
    for (const id of ['price', 'volume', 'indicator']) {
      const chart = pg.stack.chartOf(id);
      const domain = chart.getDomain('x') || [];
      panes[id] = {
        n: domain.length,
        first: domain[0],
        last: domain[domain.length - 1],
        y: (chart.getDomain('y') || []).filter((v: unknown) => typeof v === 'number') as number[],
      };
    }
    const visible = pg.visibleCandles();
    const real = visible.filter((row: any) => row.o !== undefined).length;
    const index = (key: string) => pg.poolIndexOf(key);
    return {
      panes,
      follow: pg.follow as boolean,
      slots: pg.futureSlots.length as number,
      real: pg.candles.length as number,
      newestKey: pg.candles[pg.candles.length - 1].x as string,
      visibleReal: real,
      left: index(panes.price.first),
      right: index(panes.price.last),
    };
  });
}

/**
 * 绘图区里「系列颜色」的像素数（饱和彩色 = 涨跌色 / 均线色）。
 *
 * ⚠️ 按**绘图区矩形**扫，不按画布内缩一个固定像素数 —— 后者会把右侧的价格缩放进去，
 * 轴标签的颜色一变（这套盘面改过配色）就会把「空白区」判成有内容（实测踩到）。
 */
async function seriesInk(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const dpr = pg.dpr || 1;
    const out: Record<string, number> = {};
    for (const id of ['price', 'volume', 'indicator']) {
      const chart = pg.stack.chartOf(id);
      const canvas = chart.ice.canvasEl;
      const ctx = canvas.getContext('2d');
      const plot = chart.layout.plot;
      const x0 = Math.round((plot.x + 1) * dpr);
      const y0 = Math.round((plot.y + 1) * dpr);
      const w = Math.max(1, Math.round((plot.width - 2) * dpr));
      const h = Math.max(1, Math.round((plot.height - 2) * dpr));
      const data = ctx.getImageData(x0, y0, w, h).data;
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max > 90 && max - min > 60) ink += 1;
      }
      out[id] = ink;
    }
    return out;
  });
}

async function paneCenter(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const host = document.getElementById('panes')!.getBoundingClientRect();
    return {
      x: Math.round(host.left + pg.chromeOrigin.x + pg.canvasBox.width / 2),
      y: Math.round(host.top + pg.chromeOrigin.y + pg.paneGeom.price.height / 2),
    };
  });
}

/** 从 pane 中心按住往左拖 `pixels`（左拖 = 看更新的数据 = 未来空位的方向）。 */
async function dragLeft(page: Page, pixels: number) {
  const at = await paneCenter(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  const steps = 16;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(at.x - (pixels * i) / steps, at.y, { steps: 1 });
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
}

/** 某一格的页面几何：容器原点（对齐到该格画布左上角）+ 该格绘图区（画布 CSS px）。 */
async function paneGeometry(page: Page, id: string) {
  return page.evaluate((paneId) => {
    const pg = (window as any).__page;
    const host = document.getElementById('panes')!.getBoundingClientRect();
    const geom = pg.paneGeom[paneId];
    const plot = pg.stack.chartOf(paneId).layout.plot;
    return {
      left: host.left + pg.chromeOrigin.x,
      top: host.top + pg.chromeOrigin.y + geom.top,
      plot: { x: plot.x, y: plot.y, width: plot.width, height: plot.height },
    };
  }, id);
}

/** 在某一格的绘图区里纵向拖 `pixels`（正数 = 往下拖 = 手动量程）。 */
async function dragVertical(page: Page, id: string, pixels: number) {
  const geo = await paneGeometry(page, id);
  const x = Math.round(geo.left + geo.plot.x + geo.plot.width / 2);
  const y = Math.round(geo.top + geo.plot.y + geo.plot.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  const steps = 16;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y + (pixels * i) / steps, { steps: 1 });
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
}

/** 某一格**右侧数值标尺**的中点（标尺 = 绘图区右缘到画布右缘之间那一条）。 */
async function rulerPoint(page: Page, id: string) {
  const geo = await paneGeometry(page, id);
  return {
    x: Math.round(geo.left + geo.plot.x + geo.plot.width + 12),
    y: Math.round(geo.top + geo.plot.y + geo.plot.height / 2),
  };
}

/** 在某一格**右侧数值标尺**上双击。 */
async function dblclickRuler(page: Page, id: string) {
  const at = await rulerPoint(page, id);
  await page.mouse.dblclick(at.x, at.y);
  await page.waitForTimeout(300);
}

/** 在某一格**右侧数值标尺**上滚一格（`delta < 0` = 放大）。 */
async function wheelRuler(page: Page, id: string, delta: number) {
  const at = await rulerPoint(page, id);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, delta);
  await page.waitForTimeout(200);
}

/**
 * 在某一格右侧标尺上按住往上拖 `pixels`（正数 = 往上 = 放大数值轴）。
 *
 * 分成「按下 / 分段移动 / 松手」三步暴露出来，是为了让用例能在拖动**中途**取状态，
 * 也能把指针拖回出发点再松手。
 */
async function dragRulerUp(page: Page, id: string, pixels: number, steps = 16) {
  const at = await rulerPoint(page, id);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(at.x, at.y - (pixels * i) / steps, { steps: 1 });
  }
  await page.mouse.up();
  await page.waitForTimeout(250);
}

/**
 * 某一格绘图区里**垂直网格线**的中心 x（画布 CSS px）。
 *
 * 做法：在绘图区里挑一条扫描线，把这一行按「出现最多的颜色 = 背景色」分出来，
 * 连续的非背景像素算一条线；挑线时跳过「正好压在横线上的行」（那一行整行都不是背景色）。
 * 用之前先把视窗拖进未来空位 —— 那一带只有网格，没有 K 线 / 量柱 / 指标，扫描线不会被数据污染。
 */
async function gridColumns(page: Page, id: string) {
  return page.evaluate((paneId) => {
    const pg = (window as any).__page;
    const chart = pg.stack.chartOf(paneId);
    const plot = chart.layout.plot;
    const dpr = pg.dpr || 1;
    const ctx = chart.ice.canvasEl.getContext('2d');
    const x0 = Math.round(plot.x * dpr);
    const w = Math.max(1, Math.round(plot.width * dpr));
    for (const ratio of [0.12, 0.2, 0.3, 0.42, 0.55, 0.68, 0.8]) {
      const y = Math.round((plot.y + plot.height * ratio) * dpr);
      const row = ctx.getImageData(x0, y, w, 1).data;
      const counts = new Map<string, number>();
      for (let i = 0; i < w; i++) {
        const key = `${row[i * 4]},${row[i * 4 + 1]},${row[i * 4 + 2]}`;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      let bgKey = '';
      let bgCount = 0;
      counts.forEach((count, key) => {
        if (count > bgCount) {
          bgCount = count;
          bgKey = key;
        }
      });
      // 这一行大半不是背景色 → 多半正好压在一条横线上，换一条
      if (bgCount < w * 0.6) continue;
      const bg = bgKey.split(',').map(Number);
      const isInk = (index: number): boolean => {
        const diff =
          Math.abs(row[index * 4] - bg[0]) +
          Math.abs(row[index * 4 + 1] - bg[1]) +
          Math.abs(row[index * 4 + 2] - bg[2]);
        return diff > 10;
      };
      const lines: number[] = [];
      let run: number[] = [];
      for (let i = 0; i < w; i++) {
        if (isInk(i)) {
          run.push(i);
        } else {
          if (run.length) lines.push((run[0] + run[run.length - 1]) / 2 / dpr);
          run = [];
        }
      }
      if (run.length) lines.push((run[0] + run[run.length - 1]) / 2 / dpr);
      // 一行里一条线都没有 = 这一行没落在网格上（画布还没重绘完 / 正好在两块之间）→ 换一条
      if (!lines.length) continue;
      return { lines, y: y / dpr };
    }
    return { lines: [] as number[], y: -1 };
  }, id);
}

/**
 * 数值轴的刻度：步长（数据单位）、**一档占多少像素**、档数、标签、以及三块 pane 的绘图区是否等宽对齐。
 *
 * 像素间距按「首尾两个刻度之间的实际像素 ÷ 间隔数」算 —— 刻度不一定铺满整个数据域
 * （引擎会给数据域留边），直接用轴长 ÷ (档数-1) 会偏。
 */
async function tickState(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const chart = pg.stack.chartOf('price');
    const layout = chart.layout.yAxisLayout;
    const plot = chart.layout.plot;
    const ticks = (layout.ticks || []).map(Number);
    const domain = chart.getDomain('y').map(Number);
    let step = Infinity;
    for (let i = 1; i < ticks.length; i++) {
      const d = Math.abs(ticks[i] - ticks[i - 1]);
      if (d > 0 && d < step) step = d;
    }
    const pixelSpan =
      ticks.length > 1 && domain[1] > domain[0]
        ? (plot.height * (ticks[ticks.length - 1] - ticks[0])) / (domain[1] - domain[0])
        : 0;
    const plots = ['price', 'volume', 'indicator'].map((id) => pg.stack.chartOf(id).layout.plot);
    const aligned = plots.every(
      (item) => Math.abs(item.x - plots[0].x) < 0.01 && Math.abs(item.width - plots[0].width) < 0.01
    );
    return {
      step: isFinite(step) ? step : 0,
      count: ticks.length,
      spacing: ticks.length > 1 ? pixelSpan / (ticks.length - 1) : 0,
      labels: layout.labels || [],
      aligned,
    };
  });
}

/** 最下面那条**时间轴**上的一点（绘图区下缘往下的标签带里）。 */
async function timeAxisPoint(page: Page) {
  const geo = await paneGeometry(page, 'indicator');
  return {
    x: Math.round(geo.left + geo.plot.x + geo.plot.width / 2),
    y: Math.round(geo.top + geo.plot.y + geo.plot.height + 4),
  };
}

/** 某一格的数据域窗口。 */
async function axisDomain(page: Page, id: string, axis: 'x' | 'y') {
  return page.evaluate(
    ([paneId, which]) => (window as any).__page.stack.chartOf(paneId).getDomain(which),
    [id, axis] as [string, 'x' | 'y']
  );
}

/**
 * 某一格绘图区里「系列颜色」像素的纵向范围（画布 CSS px）。
 *
 * 这就是「K 线有没有铺满绘图区」的行为判据：量程被手动拖跑之后，K 线要么被顶出绘图区
 * 被裁掉、要么缩成一小条，纵向范围立刻变小 —— 不去读任何内部字段。
 */
async function inkBox(page: Page, id: string) {
  return page.evaluate((paneId) => {
    const pg = (window as any).__page;
    const chart = pg.stack.chartOf(paneId);
    const plot = chart.layout.plot;
    const dpr = pg.dpr || 1;
    const ctx = chart.ice.canvasEl.getContext('2d');
    const x0 = Math.round((plot.x + 1) * dpr);
    const y0 = Math.round((plot.y + 1) * dpr);
    const w = Math.max(1, Math.round((plot.width - 2) * dpr));
    const h = Math.max(1, Math.round((plot.height - 2) * dpr));
    const img = ctx.getImageData(x0, y0, w, h).data;
    let top = -1;
    let bottom = -1;
    for (let cy = 0; cy < h; cy++) {
      let ink = 0;
      for (let cx = 0; cx < w; cx++) {
        const i = (cy * w + cx) * 4;
        const max = Math.max(img[i], img[i + 1], img[i + 2]);
        const min = Math.min(img[i], img[i + 1], img[i + 2]);
        if (max > 90 && max - min > 60) ink += 1;
      }
      if (ink > 0) {
        if (top < 0) top = cy;
        bottom = cy;
      }
    }
    return { top: top / dpr, bottom: bottom / dpr, height: (bottom - top + 1) / dpr };
  }, id);
}

/** 在主图上滚 `ticks` 次滚轮（`delta < 0` = 放大）。 */
async function wheel(page: Page, ticks: number, delta: number) {
  const at = await paneCenter(page);
  await page.mouse.move(at.x, at.y);
  for (let i = 0; i < ticks; i++) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(24);
  }
  await page.waitForTimeout(350);
}

/** 绘图区宽度 + 每根占多少像素 + 三块 pane 的窗口。 */
async function zoomState(page: Page) {
  return page.evaluate(() => {
    const pg = (window as any).__page;
    const chart = pg.stack.chartOf('price');
    const domain = chart.getDomain('x') || [];
    const plot = chart.layout.plot;
    const panes: Record<string, string> = {};
    for (const id of ['price', 'volume', 'indicator']) {
      const d = pg.stack.chartOf(id).getDomain('x') || [];
      panes[id] = `${d.length}|${d[0]}|${d[d.length - 1]}`;
    }
    const index = (key: string) => pg.poolIndexOf(key);
    return {
      count: domain.length,
      spacing: plot.width / Math.max(1, domain.length),
      plotWidth: plot.width,
      right: index(domain[domain.length - 1]),
      newest: pg.candles.length - 1,
      panes,
      aligned: panes.price === panes.volume && panes.price === panes.indicator,
      // x 轴标签带里「有墨的连续段」：糊成一条色带时只剩 1 段
      labelRuns: (() => {
        const bottom = pg.stack.chartOf('indicator');
        const c = bottom.ice.canvasEl;
        const ctx = c.getContext('2d');
        const dpr = pg.dpr || 1;
        const p = bottom.layout.plot;
        const y0 = Math.round((p.y + p.height + 6) * dpr);
        const h = Math.max(1, Math.round(14 * dpr));
        const x0 = Math.round(p.x * dpr);
        const w = Math.round(p.width * dpr);
        const data = ctx.getImageData(x0, y0, w, h).data;
        let runs = 0;
        let gap = 999;
        for (let cx = 0; cx < w; cx++) {
          let ink = 0;
          for (let cy = 0; cy < h; cy++) {
            const i = (cy * w + cx) * 4;
            if (data[i] > 90 || data[i + 1] > 90 || data[i + 2] > 90) ink++;
          }
          if (ink > 0) {
            if (gap >= Math.round(4 * dpr)) runs++;
            gap = 0;
          } else {
            gap++;
          }
        }
        return runs;
      })(),
    };
  });
}

test.describe('K 线终端示例页', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(PAGE, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean((window as any).__page && (window as any).__page.stack));
    await page.waitForTimeout(800);
  });

  test('光标只在按住主键时变成小手', async ({ page }) => {
    const at = await paneCenter(page);
    const cursor = () => page.evaluate(() => document.getElementById('panes')!.style.cursor);

    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(120);
    expect(await cursor(), '悬停不该变手').toBe('');

    await page.mouse.down();
    await page.waitForTimeout(80);
    expect(await cursor(), '按下就该变手').toBe('grabbing');

    await page.mouse.move(at.x - 60, at.y, { steps: 6 });
    expect(await cursor(), '拖动中保持手').toBe('grabbing');

    await page.mouse.up();
    await page.waitForTimeout(120);
    expect(await cursor(), '松手收回').toBe('');
  });

  test('停在最新 K 上时向左拖进未来空位，窗口跨度不变', async ({ page }) => {
    const start = await snapshot(page);
    expect(start.follow, '起手应当跟盘').toBe(true);
    expect(start.panes.price.last, '跟盘时右端就是最新 K').toBe(start.newestKey);
    expect(start.right, '起手右端还是真实 K').toBeLessThan(start.real);

    await dragLeft(page, 260);
    const after = await snapshot(page);

    expect(after.follow, '自己拖过就不再跟盘').toBe(false);
    expect(after.slots, '未来空位要有货').toBeGreaterThan(0);
    expect(after.right, '窗口右端应当已经进到未来空位里').toBeGreaterThanOrEqual(after.real);
    expect(after.panes.price.n, '跨度不许被改写').toBe(start.panes.price.n);
    expect(after.left, '左端不许飞到最老一根').toBeGreaterThan(start.left);
  });

  test('拖到未来深处：三块 pane 同窗，且都是空白', async ({ page }) => {
    await dragLeft(page, 380);
    await dragLeft(page, 380);
    await dragLeft(page, 380);
    const deep = await snapshot(page);
    expect(deep.visibleReal, '深处的视窗里不该还有真实 K').toBe(0);

    const { price, volume, indicator } = deep.panes;
    expect(volume.first, '量图要和主图同窗').toBe(price.first);
    expect(indicator.first, '副图要和主图同窗').toBe(price.first);
    expect(volume.last).toBe(price.last);
    expect(indicator.last).toBe(price.last);

    for (const [id, pane] of Object.entries(deep.panes)) {
      expect(pane.y.length, `${id} 的量程不能塌`).toBeGreaterThan(0);
      for (const value of pane.y) expect(Number.isFinite(value), `${id} 量程是 NaN`).toBe(true);
    }
    expect(deep.panes.price.y[0], '价格轴还应当在价格量级上').toBeGreaterThan(1000);

    const ink = await seriesInk(page);
    expect(ink.price, '未来区不该有 K 线').toBe(0);
    expect(ink.volume, '未来区不该有量柱').toBe(0);
    expect(ink.indicator, '未来区不该有指标').toBe(0);
  });

  test('回到最新：重新跟盘并贴住最新 K', async ({ page }) => {
    await dragLeft(page, 380);
    await dragLeft(page, 380);
    await page.click('#btn-latest');
    await page.waitForTimeout(600);
    const home = await snapshot(page);
    expect(home.follow).toBe(true);
    expect(home.panes.price.last).toBe(home.newestKey);
    expect(home.panes.price.n).toBeGreaterThan(50);
    expect(home.visibleReal).toBe(home.panes.price.n);
  });

  test('右侧标尺上双击：数值轴自适应（x 窗口一根不动）', async ({ page }) => {
    // 暂停推流：像素判据要的是「同一份数据」，最新一根的高低价还在长会干扰比较
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);

    const startY = await axisDomain(page, 'price', 'y');
    const startX = await axisDomain(page, 'price', 'x');
    const startInk = await inkBox(page, 'price');

    // ① 纵向拖过 = 手动量程：K 线不再铺满绘图区
    await dragVertical(page, 'price', 160);
    const draggedY = await axisDomain(page, 'price', 'y');
    const draggedInk = await inkBox(page, 'price');
    expect(draggedY[0]).not.toBe(startY[0]);
    expect(draggedInk.height, '拖过之后 K 线不该还铺满').toBeLessThan(startInk.height - 20);

    // ② 在右侧标尺上双击 = 自适应：量程回到「按可见窗口算出来的那一段」
    await dblclickRuler(page, 'price');
    const auto = await page.evaluate(() => (window as any).__page.visiblePriceRange());
    const fittedY = await axisDomain(page, 'price', 'y');
    expect(fittedY[0], '下端要盖住可见窗口的最低影线').toBeLessThanOrEqual(auto.min + 1e-6);
    expect(fittedY[1], '上端要盖住可见窗口的最高影线').toBeGreaterThanOrEqual(auto.max - 1e-6);
    // 可见窗口没变（纵向拖不改 x），所以量程应当**原样**回到拖之前那一段
    expect(fittedY, '量程回到拖之前的自适应量程').toEqual(startY);
    expect(await axisDomain(page, 'price', 'x'), '自适应只管 y，x 窗口一根不动').toEqual(startX);
    expect((await inkBox(page, 'price')).height, 'K 线又铺回原来的高度').toBeCloseTo(startInk.height, 0);
    expect(
      await page.evaluate(() => document.getElementById('s-hint')!.textContent),
      '给出了手势反馈'
    ).toContain('自适应');

    // ③ 落在绘图区里的双击不是这个手势（手动量程要原样保留）
    await dragVertical(page, 'price', 120);
    const manualY = await axisDomain(page, 'price', 'y');
    const geo = await paneGeometry(page, 'price');
    await page.mouse.dblclick(
      Math.round(geo.left + geo.plot.x + geo.plot.width / 2),
      Math.round(geo.top + geo.plot.y + geo.plot.height / 2)
    );
    await page.waitForTimeout(300);
    expect(await axisDomain(page, 'price', 'y')).toEqual(manualY);
  });

  test('双击标尺不该把「跟盘」踢掉（量程调整不外抛 pan / zoom 事件）', async ({ page }) => {
    const before = await snapshot(page);
    await dblclickRuler(page, 'price');
    const after = await snapshot(page);
    expect(after.follow).toBe(true);
    expect(after.panes.price.first).toBe(before.panes.price.first);
    expect(after.panes.price.last).toBe(before.newestKey);
    expect(await page.evaluate(() => document.getElementById('btn-latest')!.style.display)).toBe('none');
  });

  test('标尺上滚轮：缩放数值轴；绘图区里的滚轮仍是时间轴缩放', async ({ page }) => {
    const beforeX = await axisDomain(page, 'price', 'x');
    const beforeY = await axisDomain(page, 'price', 'y');
    const beforeSpan = Number(beforeY[1]) - Number(beforeY[0]);

    // ① 标尺上往上滚 = 放大数值轴：窗口变窄，时间窗口一根不动
    await wheelRuler(page, 'price', -120);
    const zoomed = await axisDomain(page, 'price', 'y');
    expect(Number(zoomed[1]) - Number(zoomed[0]), '滚上去要把价格轴放大').toBeLessThan(beforeSpan);
    expect(await axisDomain(page, 'price', 'x'), '标尺上的滚轮不该动时间窗口').toEqual(beforeX);
    // 指针停在标尺上时不该出现「准星横线 + 价签」—— 那是绘图区里的读数，标尺上不是
    expect(
      await page.evaluate(() => getComputedStyle(document.querySelector('.hline')!).display),
      '标尺上不该出现悬空的准星横线'
    ).toBe('none');

    // ② 绘图区里的滚轮照旧只动 x（引擎那条路径没被抢走），**手动量程原样保留**
    await wheel(page, 3, -120);
    expect(await axisDomain(page, 'price', 'x'), '绘图区滚轮照旧缩放时间轴').not.toEqual(beforeX);
    expect(await axisDomain(page, 'price', 'y'), '绘图区滚轮不该动数值轴').toEqual(zoomed);

    // ③ 双击标尺把量程还回去 → y 回到「自动」：盖住当前可见窗口那一段
    await dblclickRuler(page, 'price');
    const auto = await page.evaluate(() => (window as any).__page.visiblePriceRange());
    const fitted = await axisDomain(page, 'price', 'y');
    expect(fitted[0]).toBeLessThanOrEqual(auto.min + 1e-6);
    expect(fitted[1]).toBeGreaterThanOrEqual(auto.max - 1e-6);
  });

  test('触控板横向双指 = 平移时间轴（方向与鼠标拖拽同向；竖向仍然归缩放）', async ({ page }) => {
    const start = await snapshot(page);
    const at = await paneCenter(page);
    const swipe = async (deltaX: number, times: number) => {
      await page.mouse.move(at.x, at.y);
      for (let i = 0; i < times; i++) {
        await page.mouse.wheel(deltaX, 0);
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(300);
      return snapshot(page);
    };

    // ① 横向（deltaX < 0 = 向右滚 = 内容右移）：往老数据走 —— 根数不变、首根下标变小、退出跟盘
    const older = await swipe(-40, 8);
    expect(older.panes.price.n, '横向双指不该缩放（窗口根数必须不变）').toBe(start.panes.price.n);
    expect(older.left, 'deltaX < 0 要往老数据走').toBeLessThan(start.left);
    expect(older.follow, '手动平移之后要退出跟盘').toBe(false);

    // ② 反向：同一档像素要原路走回新数据 —— 方向不能只有一半是对的
    const newer = await swipe(40, 8);
    expect(newer.panes.price.n, '横向双指仍然不是缩放').toBe(start.panes.price.n);
    expect(newer.left, 'deltaX > 0 要往新数据走').toBeGreaterThan(older.left);

    // ③ 竖向（deltaY 为主）：照旧是缩放 —— 这一笔不能被横向那条抢走
    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    const zoomed = await snapshot(page);
    expect(zoomed.panes.price.n, '竖向双指仍然是缩放').toBeLessThan(newer.panes.price.n);
  });

  test('武装画线工具时，横向双指仍然只平移（滚轮不归画线层管）', async ({ page }) => {
    const start = await snapshot(page);
    const at = await paneCenter(page);

    // 武装画线工具：画线层只用 pointer 事件，滚轮**不该**被它接管
    await page.click('#draw-bar [data-tool="trend"]');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).__page.drawing.mode()), '画线工具要先真的武装上').toBe('trend');

    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(-40, 0);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    const panned = await snapshot(page);
    expect(panned.panes.price.n, '武装状态下横向双指也不该缩放（根数必须不变）').toBe(start.panes.price.n);
    expect(panned.left, '武装状态下横向双指照样要平移').toBeLessThan(start.left);

    // 竖向也照旧归引擎缩放 —— 滚轮没被画线层整条吃掉
    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    expect((await snapshot(page)).panes.price.n, '武装状态下竖向仍然是缩放').toBeLessThan(panned.panes.price.n);
  });

  test('底部时间轴上双击：重置时间轴（默认根数 + 回到最新）', async ({ page }) => {
    const start = await snapshot(page);
    await wheel(page, 8, -120);
    const zoomed = await snapshot(page);
    expect(zoomed.panes.price.n, '先得真的放大过').toBeLessThan(start.panes.price.n);

    const at = await timeAxisPoint(page);
    await page.mouse.dblclick(at.x, at.y);
    await page.waitForTimeout(500);
    const home = await snapshot(page);
    expect(home.follow, '时间轴重置 = 回到跟盘').toBe(true);
    expect(home.panes.price.last, '右端贴住最新一根').toBe(home.newestKey);
    expect(home.panes.price.n, '回到默认根数').toBe(start.panes.price.n);
    expect(
      await page.evaluate(() => document.getElementById('s-hint')!.textContent),
      '给出了手势反馈'
    ).toContain('时间轴');
  });

  test('标尺上按住上下拖：数值轴跟着缩放（向上拖 = 放大），x 窗口不动', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const beforeX = await axisDomain(page, 'price', 'x');
    const cursor = () => page.evaluate(() => document.getElementById('panes')!.style.cursor);
    const at = await rulerPoint(page, 'price');

    // 光标：标尺上悬停就是「上下箭头」（那里按下是拖拽缩放，不是平移小手）
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(120);
    expect(await cursor(), '悬停标尺要给 ns-resize').toBe('ns-resize');
    // 基准窗口在悬停稳定之后读：暂停之后可能还有一帧待调度的视图刷新会把自动量程从 700 → 650 重算，
    // 读早了基准就比 pointerdown 时快照的窗口旧（偶发差一档刻度，实测 [41900,42600] vs [41950,42600]）
    // 等自动量程稳定：挂载后的 ResizeObserver / 刻度密度重排可能再刷新一次（niceDomain 会挪一档）
    let beforeY = (await axisDomain(page, 'price', 'y')).map(Number);
    for (let k = 0; k < 15; k++) {
      await page.waitForTimeout(80);
      const next = (await axisDomain(page, 'price', 'y')).map(Number);
      if (next[0] === beforeY[0] && next[1] === beforeY[1]) break;
      beforeY = next;
    }
    const span0 = beforeY[1] - beforeY[0];

    // 按住往上拖 80px = 放大；拖动中途指针离开标尺也不许丢
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) {
      await page.mouse.move(at.x - (i > 8 ? 30 : 0), at.y - (80 * i) / 16, { steps: 1 });
    }
    const dragged = (await axisDomain(page, 'price', 'y')).map(Number);
    expect(dragged[1] - dragged[0], '向上拖要把数值轴放大').toBeLessThan(span0);
    expect(await cursor(), '拖动中保持 ns-resize').toBe('ns-resize');
    expect(await axisDomain(page, 'price', 'x'), '标尺拖拽不该动时间窗口').toEqual(beforeX);

    // 指针拖回出发点再松手 = 窗口原样（快照口径，不累积误差）
    await page.mouse.move(at.x, at.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    // 拖回出发点 → 回到自动量程：允许自动量程重排时重取整差一档（niceDomain 会随 tickCount 挪 50；
    // 手动量程的精确还原由库侧 tests/axisView.test.ts 守住，页面层只要求几何回到同一视野）
    const backY = (await axisDomain(page, 'price', 'y')).map(Number);
    const spanBack = backY[1] - backY[0];
    expect(Math.abs(spanBack - span0), `拖回去窗口跨度应回到原样：${JSON.stringify({ backY, beforeY })}`).toBeLessThanOrEqual(
      Math.max(120, span0 * 0.2)
    );
    expect(Math.abs((backY[0] + backY[1]) / 2 - (beforeY[0] + beforeY[1]) / 2)).toBeLessThanOrEqual(60);
    expect(await cursor(), '松手后回到 ns-resize（指针还在标尺上）').toBe('ns-resize');

    // 绘图区里的指针仍然是「按下去才变手」的老规矩
    const center = await paneCenter(page);
    await page.mouse.move(center.x, center.y);
    await page.waitForTimeout(120);
    expect(await cursor(), '绘图区悬停不给 ns-resize').toBe('');
  });

  /**
   * 刻度密度的带子是 **17~47px**（不是 19~47）：
   * 目标一档是「主题字号 × 2.5」= 27.5px，而引擎的步长梯子只有 1/2/5 ——
   * 取「离目标最近」那一档时最坏会差 √2（27.5/√2 ≈ 19.4）；再叠上引擎对数据域的取整，
   * 实际间距还能再低 ~10%（**实测命中过 17.70px**，随机演示数据下每几十次跑出现一次）。
   * 所以门禁按「不挤成一团」定在 16px：真正坏掉的密度（比如退回固定 5 档）是 57~71px，
   * 或者干脆挤到 10px 以下，两者都逃不掉。
   */
  test('刻度密度：价格轴一档落在 17~47px（默认 5 档那会儿是 57~71px），缩放后仍然稳', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const before = await tickState(page);
    expect(before.count, '默认就要给足档数（不是 5 档）').toBeGreaterThanOrEqual(8);
    expect(before.spacing, '一档至少 16px（目标 27.5，梯子最坏 √2、再叠域取整）').toBeGreaterThan(16);
    expect(before.spacing, '一档最多 47px（1/2/5 梯子的粒度）').toBeLessThan(48);
    expect(before.aligned).toBe(true);

    // 缩放（标尺上按住往上拖）：窗口窄了，密度要跟着重算，而不是固定在某个档数上
    await dragRulerUp(page, 'price', 200);
    const zoomed = await tickState(page);
    expect(zoomed.count, '窄窗口也要有好几档').toBeGreaterThanOrEqual(4);
    expect(zoomed.spacing, '缩到再细也不许挤成一团').toBeGreaterThan(16);
    expect(zoomed.spacing, '缩到再细也不许稀下去').toBeLessThan(48);
    expect(zoomed.step, '放大之后刻度只会更细，不会更粗').toBeLessThanOrEqual(before.step);
    expect(zoomed.labels).not.toEqual(before.labels);
    expect(zoomed.aligned, '标签变长也没把三块图的绘图区挤歪').toBe(true);

    // 双击标尺回到自适应：刻度回到同一档（允许因绘图区高度 1px 抖动差一档 ——
    // 档数是按「绘图区高度 ÷ 一档最小像素」反推的，边界上会跳一格），密度仍在带内、三块仍对齐
    await dblclickRuler(page, 'price');
    const home = await tickState(page);
    expect(Math.abs(home.step - before.step)).toBeLessThanOrEqual(before.step);
    expect(home.spacing).toBeGreaterThan(16);
    expect(home.spacing).toBeLessThan(48);
    expect(home.aligned).toBe(true);

    // 三块 pane 的档数各自按自己的轴长算：价格轴最密，成交量 / 副图够用就好
    const others = await page.evaluate(() => {
      const pg = (window as any).__page;
      return ['volume', 'indicator'].map((id) => {
        const layout = pg.stack.chartOf(id).layout.yAxisLayout;
        return { id, count: (layout.ticks || []).length };
      });
    });
    for (const pane of others) {
      expect(pane.count, `${pane.id} 至少两档`).toBeGreaterThanOrEqual(2);
      expect(pane.count, `${pane.id} 不该挤成一团`).toBeLessThanOrEqual(10);
    }
  });

  test('价格轴刻度带两位小数（价签 / 抬头同口径），三块 pane 仍然等宽对齐', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const state = await tickState(page);
    // 标签都是「整数部分.两位小数」
    for (const label of state.labels) {
      expect(label.trim(), `刻度 ${label}`).toMatch(/^[\d,]+\.\d{2}%?$/);
    }
    expect(state.aligned, '标签变长也没把三块 pane 挤歪').toBe(true);

    // 缩细之后仍然是两位小数（不是「只在整数刻度上加小数」）
    await dragRulerUp(page, 'price', 140);
    const zoomed = await tickState(page);
    for (const label of zoomed.labels) {
      expect(label.trim(), `缩放后刻度 ${label}`).toMatch(/^[\d,]+\.\d{2}%?$/);
    }
    expect(zoomed.aligned).toBe(true);

    // 最新的价签是同一口径（页面自己画的那些也是两位小数）
    const tag = await page.evaluate(() => document.querySelector('.tag.last')!.textContent);
    expect(tag).toMatch(/^[\d,]+\.\d{2}$/);

    // 指针进绘图区：准星价签 + 抬头 OHLC 也走同一份格式化
    const center = await paneCenter(page);
    await page.mouse.move(center.x, center.y);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.querySelector('.tag.price')!.textContent)).toMatch(/^[\d,]+\.\d{2}$/);
    expect(await page.evaluate(() => document.querySelector('.ohlc [data-k="close"]')!.textContent)).toMatch(/^[\d,]+\.\d{2}$/);
  });

  test('背景是方格：垂直网格线跟时间标签同一批位置，三块 pane 对齐', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    // 拖进未来空位：那一片只有网格，扫描线不会被 K 线 / 量柱 / 指标污染
    await dragLeft(page, 380);
    await dragLeft(page, 380);
    await dragLeft(page, 380);
    const deep = await snapshot(page);
    expect(deep.visibleReal).toBe(0);
    // 拖动是 rAF 节流的刷新，等三块画布都画完再扫像素
    await page.waitForTimeout(300);

    const price = await gridColumns(page, 'price');
    const volume = await gridColumns(page, 'volume');
    const indicator = await gridColumns(page, 'indicator');
    expect(price.y, '找到了一条干净的扫描线').toBeGreaterThan(0);
    expect(price.lines.length, '竖线要成网格，不是一片栅栏也不是没有').toBeGreaterThanOrEqual(3);

    // 跟时间标签同一批位置：竖线数量 = 底图上真画出来的标签数
    const drawnLabels = await page.evaluate(() => {
      const pg = (window as any).__page;
      const layout = pg.stack.chartOf('indicator').layout.xAxisLayout;
      return (layout.labels || []).filter((text: string) => text !== '').length;
    });
    expect(price.lines.length).toBe(drawnLabels);

    // 三块 pane 的竖线落在同一批 x 上（方格要能贯穿整摞 pane）
    for (const other of [volume, indicator]) {
      expect(other.lines.length).toBe(price.lines.length);
      for (let i = 0; i < price.lines.length; i++) {
        expect(Math.abs(other.lines[i] - price.lines[i])).toBeLessThanOrEqual(1.5);
      }
    }
  });

  test('键盘：←/→ 平移时间轴、↑/↓ 缩放价格轴、+/- 缩放时间轴、Home 回到最新', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const start = await snapshot(page);
    expect(start.follow).toBe(true);

    // ←：整窗往左挪一屏的 10%（看更老的数据），跨度不变，并转成手动
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(300);
    const left = await snapshot(page);
    expect(left.follow, '键盘平移也是「用户动过视窗」').toBe(false);
    expect(left.left).toBeLessThan(start.left);
    expect(left.panes.price.n, '平移不是缩放').toBe(start.panes.price.n);

    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    const back = await snapshot(page);
    expect(back.left).toBeGreaterThan(left.left);
    expect(back.panes.price.n).toBe(start.panes.price.n);

    // ↑/↓：缩放价格轴（放大 → 窗口变窄，再按回来）
    //
    // 先把价格轴顶到**夹取上限**（引擎的数值轴缩放不许超出完整数据域，`maxSpan` 默认 1）：
    // 不顶住的话，「按回来」是不是能长回原样取决于这次随机演示数据里影线有多长 ——
    // 那是数据相关的，不该由用例来赌（实测踩到过一次）。
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    const y0 = (await axisDomain(page, 'price', 'y')).map(Number);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
    const y1 = (await axisDomain(page, 'price', 'y')).map(Number);
    expect(y1[1] - y1[0], '↑ 放大价格轴').toBeLessThan(y0[1] - y0[0]);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    const y2 = (await axisDomain(page, 'price', 'y')).map(Number);
    expect(y2[1] - y2[0]).toBeGreaterThan(y1[1] - y1[0]);

    // `+` / `-`：缩放时间轴（根数变少 / 变多）
    const n0 = (await snapshot(page)).panes.price.n;
    await page.keyboard.press('Equal');
    await page.waitForTimeout(300);
    const n1 = (await snapshot(page)).panes.price.n;
    expect(n1, '`+` 放大时间轴').toBeLessThan(n0);
    await page.keyboard.press('Minus');
    await page.waitForTimeout(300);
    expect((await snapshot(page)).panes.price.n).toBeGreaterThan(n1);

    // Home：回到最新 + 跟盘
    await page.keyboard.press('Home');
    await page.waitForTimeout(500);
    const home = await snapshot(page);
    expect(home.follow).toBe(true);
    expect(home.panes.price.last).toBe(home.newestKey);
  });

  test('每个 pane 左上角一行图例（含当前值），主图中央有淡水印', async ({ page }) => {
    // 不悬停也读「最后一根真实 K」：抬头与两块副图的图例都该有数
    const state = await page.evaluate(() => {
      const pg = (window as any).__page;
      const text = (selector: string) => {
        const node = document.querySelector(selector) as HTMLElement | null;
        return node ? (node.textContent || '').replace(/\s+/g, ' ').trim() : null;
      };
      const watermark = document.querySelector('.watermark') as HTMLElement | null;
      const plot = pg.stack.chartOf('price').layout.plot;
      const parts = (selector: string) =>
        Array.from(document.querySelectorAll(`${selector} > span`)).map((node) =>
          (node.textContent || '').replace(/\s+/g, ' ').trim()
        );
      return {
        ohlc: text('.ohlc'),
        volume: text('.pane-title[data-pane="volume"]'),
        volumeParts: parts('.pane-title[data-pane="volume"]'),
        indicator: text('.pane-title[data-pane="indicator"]'),
        indicatorParts: parts('.pane-title[data-pane="indicator"]'),
        watermark: watermark ? watermark.textContent : null,
        watermarkLeft: watermark ? parseFloat(watermark.style.left) : 0,
        watermarkTop: watermark ? parseFloat(watermark.style.top) : 0,
        centerLeft: plot.x + plot.width / 2,
        centerTop: plot.y + plot.height / 2,
        volumeTop: parseFloat((document.querySelector('.pane-title[data-pane="volume"]') as HTMLElement | null)?.style.top || ''),
        indicatorTop: parseFloat((document.querySelector('.pane-title[data-pane="indicator"]') as HTMLElement | null)?.style.top || ''),
      };
    });
    // 抬头**不再重复**交易对与周期（那两样在抬头行与工具条上已经有了，对齐合约盘面的分法）
    expect(state.ohlc, '抬头不重复交易对').not.toContain('SYN/USDT');
    expect(state.ohlc, '抬头有开高低收的数').toMatch(/开 [\d,]+\.\d{2}/);
    // 字段顺序：时间在最前 → 开高低收 → 涨跌幅 → 振幅
    expect(state.ohlc, '时间在最前').toMatch(/^[\d/:-\s]+\s*开 /);
    // 涨跌幅是**带符号**的（`+0.02%` / `-1.05%`），振幅恒正不带符号
    expect(state.ohlc, '抬头有涨跌幅与振幅').toMatch(/涨跌幅 ?[+-]?[\d.]+%/);
    expect(state.ohlc, '抬头有振幅').toMatch(/振幅 ?[\d.]+%/);
    // 图例由若干 span 拼成（间距走 CSS，文本里不带空格）
    expect(state.volumeParts[0]).toBe('Vol(SYN)');
    expect(state.volumeParts[1]).toMatch(/^[\d.]+[KMB]?$/);
    expect(state.indicatorParts[0]).toBe('MACD');
    expect(state.indicatorParts[1]).toBe('12 26 9');
    expect(state.indicatorParts.join(' '), '副图图例带当前值').toMatch(/DIF -?\d/);
    expect(state.indicatorParts.join(' ')).toMatch(/DEA -?\d/);

    expect(state.watermark).toBe('SYN/USDT');
    expect(Math.abs(state.watermarkLeft - state.centerLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(state.watermarkTop - state.centerTop)).toBeLessThanOrEqual(1);

    // 两块副图的图例各自贴在自己那一格的上方（不是都挤在主图上）
    expect(state.volumeTop).toBeGreaterThan(0);
    expect(state.volumeTop).toBeLessThan(state.indicatorTop);
  });

  test('顶部工具条（库组件）占带在图上：悬停提示、点击展开、Esc 收起，收藏周期照旧一键切换', async ({ page }) => {
    const menus = ['intervals', 'type', 'indicators', 'drawings', 'display'];
    const triggers = () =>
      page.evaluate((names) =>
        Array.from(document.querySelectorAll('.ice-toolbar [data-item]'))
          .filter((node) => names.indexOf(node.getAttribute('data-item') || '') >= 0)
          .map((node) => {
            const button = node.querySelector('.ice-toolbar-btn')!;
            return {
              menu: node.getAttribute('data-item'),
              title: button.getAttribute('title'),
              icons: button.querySelectorAll('svg').length,
              text: (button.textContent || '').trim(),
              on: button.classList.contains('on'),
            };
          }),
        menus
      );
    const panel = (id: string) => page.evaluate((item) => !(document.querySelector(`.ice-toolbar [data-item="${item}"] .ice-toolbar-panel`) as HTMLElement).hidden, id);

    const start = await triggers();
    expect(start.map((item) => item.menu)).toEqual(menus);
    for (const item of start) {
      expect(item.icons, `${item.menu} 是图标按钮`).toBe(1);
      expect(item.title, `${item.menu} 有悬停提示`).toBeTruthy();
    }
    // 五个菜单里只有「周期」带文字（周期本身是文字信息）；收藏那一排是另外几个自定义项
    // 周期那一栏的文字与下拉、收藏按钮同一套（中文是 `5分钟`，不再是 `5m`）
    expect(start.filter((item) => item.text).map((item) => item.text)).toEqual(['5分钟']);
    expect(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('.ice-toolbar [data-item^="fav:"]')).map((node) => (node.textContent || '').trim())
      ),
      '收藏的周期就是那一排自定义项'
    ).toEqual(['1秒', '15分钟', '1小时', '4小时', '1天', '1周']);
    // 按菜单名取，别按下标（列表随时会插新图标）
    const byMenu = (items: Array<{ menu: string | null }>, name: string) => items.find((item) => item.menu === name)!;
    // 指标默认开着 MA → 图标上带状态点；还没武装画线工具 → 不点
    expect(byMenu(start, 'indicators').on).toBe(true);
    expect(byMenu(start, 'drawings').on).toBe(false);
    expect(byMenu(start, 'type').on, '默认是蜡烛，不点状态点').toBe(false);

    // 占带：工具条在 pane 栈顶部那一条，画布从它下面开始（不悬浮、不盖住最上面那几根 K 线）
    const band = await page.evaluate(() => {
      const host = document.getElementById('panes')!;
      // 「带」是页面那一行 `.chart-band`（里面装着库工具条 + 视图切换）—— 库组件的内部结构页面不碰
      const bar = host.querySelector('.chart-band') as HTMLElement;
      const canvas = (window as any).__page.stack.chartOf('price').ice.canvasEl as HTMLCanvasElement;
      return {
        first: host.firstElementChild === bar,
        hasToolbar: !!bar.querySelector('.ice-toolbar'),
        barBottom: bar.getBoundingClientRect().bottom,
        canvasTop: canvas.getBoundingClientRect().top,
      };
    });
    expect(band.first, '带占在容器顶部').toBe(true);
    expect(band.hasToolbar, '库里那条工具条在带里').toBe(true);
    expect(band.barBottom, '带在画布上方').toBeLessThanOrEqual(band.canvasTop + 1);

    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-btn');
    expect(await panel('indicators'), '点图标展开面板').toBe(true);
    // 指标是多选：勾一个之后面板保持展开
    const before = await page.evaluate(() => Boolean((window as any).__page.indicators.ema));
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-ind="ema"]');
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => Boolean((window as any).__page.indicators.ema))).toBe(!before);
    expect(await panel('indicators'), '勾选时保持展开').toBe(true);

    await page.keyboard.press('Escape');
    expect(await panel('indicators'), 'Esc 收起').toBe(false);

    // 画线工具武装起来 → 铅笔图标点状态点，选中项自动收起面板
    await page.click('.ice-toolbar [data-item="drawings"] .ice-toolbar-btn');
    await page.click('.ice-toolbar [data-item="drawings"] .ice-toolbar-panel [data-tool="trend"]');
    await page.waitForTimeout(150);
    const armed = await triggers();
    expect(byMenu(armed, 'drawings'), '武装画线工具时点状态点').toMatchObject({ on: true });
    expect(await panel('drawings'), '选工具后自动收起').toBe(false);
    await page.keyboard.press('Escape');

    // 周期：图标按钮上的文字跟着走，收藏项照旧一键切换
    await page.click('.ice-toolbar [data-item="fav:15m"] .ice-toolbar-btn');
    await page.waitForTimeout(300);
    // 触发器跟着当前周期走，且用的是**显示名**（`15分钟`），不是 key（`15m`）
    expect(await page.evaluate(() => document.querySelector('.ice-toolbar [data-item="intervals"] .lbl')!.textContent)).toBe('15分钟');
    expect(await page.evaluate(() => (window as any).__page.intervalKey)).toBe('15m');
  });

  test('图表类型：折线 / 面积只换渲染，交易语义（影线量程 / 成交量 / 抬头）不动', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const state = () =>
      page.evaluate(() => {
        const pg = (window as any).__page;
        const chart = pg.stack.chartOf('price');
        const axis = chart.getOption().yAxis;
        const option = Array.isArray(axis) ? axis[0] : axis;
        return {
          chartType: pg.chartType,
          seriesTypes: (chart.getOption().series || []).map((s: any) => s.type),
          yMin: option.min,
          yMax: option.max,
          volumeSeries: (pg.stack.chartOf('volume').getOption().series || []).length,
          close: document.querySelector('.ohlc [data-k="close"]')!.textContent,
        };
      });

    const candle = await state();
    expect(candle.seriesTypes[0]).toBe('candlestick');
    expect(candle.close).toMatch(/[\d,]+\.\d{2}/);

    const pick = async (type: string) => {
      await page.click('.ice-toolbar [data-item="type"] .ice-toolbar-btn');
      await page.waitForTimeout(120);
      await page.click(`.ice-toolbar [data-item="type"] .ice-toolbar-panel [data-type="${type}"]`);
      await page.waitForTimeout(450);
      return state();
    };

    const line = await pick('line');
    expect(line.chartType).toBe('line');
    expect(line.seriesTypes[0], '主图换成折线').toBe('line');
    expect(line.yMin, '影线量程照旧（不是只用收盘价）').toBeLessThanOrEqual(candle.yMin + 1e-6);
    expect(line.yMax).toBeGreaterThanOrEqual(candle.yMax - 1e-6);
    expect(line.volumeSeries, '成交量副图照旧').toBe(candle.volumeSeries);
    expect(line.close, '抬头照旧读得出开高低收').toMatch(/[\d,]+\.\d{2}/);

    expect((await pick('area')).seriesTypes[0]).toBe('area');
    expect((await pick('hollow')).seriesTypes[0]).toBe('candlestick');
    expect((await pick('candle')).chartType).toBe('candle');
  });

  test('价格轴右键菜单：线性 / 对数 / 百分比 / 自动量程', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    const at = await rulerPoint(page, 'price');

    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.getElementById('ctx-menu')!.classList.contains('open'))).toBe(true);

    await page.click('#ctx-menu [data-scale="percent"]');
    await page.waitForTimeout(400);
    const percent = await tickState(page);
    expect(percent.labels.length).toBeGreaterThan(3);
    for (const label of percent.labels) expect(label.trim()).toMatch(/^[+-]?\d+\.\d{2}%$/);
    expect(percent.aligned, '百分比坐标下三块 pane 仍然等宽').toBe(true);

    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.click('#ctx-menu [data-scale="log"]');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (window as any).__page.stack.chartOf('price').getOption().yAxis.type)).toBe('log');

    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.click('#ctx-menu [data-scale="linear"]');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (window as any).__page.stack.chartOf('price').getOption().yAxis.type)).not.toBe('log');

    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.click('#ctx-menu [data-scale="auto"]');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.getElementById('s-hint')!.textContent)).toContain('自适应');
  });

  test('指标参数可改：MACD 快线 6 → 副图与图例跟着走', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    await page.click('.ice-toolbar [data-item="indicators"] .ice-toolbar-btn');
    await page.waitForTimeout(150);
    const input = page.locator('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-param="macdFast"]');
    await input.fill('6');
    await input.press('Enter');
    await page.waitForTimeout(500);

    expect(await page.evaluate(() => (window as any).__page.macdParams.fast)).toBe(6);
    expect(
      await page.evaluate(() => document.querySelector('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel')!.textContent)
    ).toContain('MACD(6,26,9)');
    expect(
      await page.evaluate(() => document.querySelector('.pane-title[data-pane="indicator"]')!.textContent)
    ).toContain('MACD6 26 9');
    // 慢线必须比快线长：填一个比快线还小的慢线会被抬到 fast + 1
    const slow = page.locator('.ice-toolbar [data-item="indicators"] .ice-toolbar-panel [data-param="macdSlow"]');
    await slow.fill('3');
    await slow.press('Enter');
    await page.waitForTimeout(300);
    const params = await page.evaluate(() => (window as any).__page.macdParams);
    expect(params.slow).toBeGreaterThan(params.fast);
  });

  test('左侧画线图标条：选中态 / Esc 退出 / 清空', async ({ page }) => {
    const tools = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.draw-tool')).map((node) => node.getAttribute('data-tool') || node.getAttribute('data-action'))
    );
    expect(tools).toEqual(['trend', 'hline', 'vline', 'rect', 'delete', 'clear']);

    await page.click('#draw-bar [data-tool="trend"]');
    await page.waitForTimeout(200);
    const armed = await page.evaluate(() => ({
      mode: (window as any).__page.drawing.mode(),
      active: Array.from(document.querySelectorAll('.draw-tool.on')).map((node) => node.getAttribute('data-tool')),
      hint: document.getElementById('s-hint')!.textContent,
    }));
    expect(armed.mode).toBe('trend');
    expect(armed.active).toEqual(['trend']);

    // Esc 退出（主流看盘软件里 Esc 就是取消当前绘制）
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).__page.drawing.mode())).toBeNull();
    expect(await page.evaluate(() => document.querySelectorAll('.draw-tool.on').length)).toBe(0);
  });

  test('画线图标条压在绘图区左侧那段留白上：两者之间不留空档，时间标签也不被裁', async ({ page }) => {
    const r = await page.evaluate(() => {
      const pg = (window as any).__page;
      const bar = document.getElementById('draw-bar')!.getBoundingClientRect();
      const price = pg.stack.chartOf('price');
      const priceCanvas = price.ice.canvasEl as HTMLCanvasElement;
      const priceRect = priceCanvas.getBoundingClientRect();
      const pricePlot = price.layout.plot;
      // 时间标签画在**最下面那块** pane 上（上面两块 show:false，但绘图区照样对齐）
      const bottom = pg.stack.chartOf('indicator');
      const canvas = bottom.ice.canvasEl as HTMLCanvasElement;
      const rect = canvas.getBoundingClientRect();
      const ctx = canvas.getContext('2d')!;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const dpr = canvas.width / rect.width;
      const plot = bottom.layout.plot;
      const y0 = Math.round((plot.y + plot.height) * dpr);
      let firstInk = canvas.width;
      for (let x = 0; x < canvas.width; x++) {
        let n = 0;
        for (let y = y0; y < canvas.height; y++) if (data[(y * canvas.width + x) * 4 + 3] > 10) n++;
        if (n > 1) {
          firstInk = x;
          break;
        }
      }
      return {
        barRight: bar.right,
        plotLeft: priceRect.left + pricePlot.x,
        firstLabelCss: firstInk / dpr,
        plotInset: plot.x,
      };
    });
    // 留白是给首末 x 标签探出用的（引擎按标签半宽兜底），本来就空 —— 工具条正好压在上面
    expect(Math.abs(r.barRight - r.plotLeft), '工具条右缘要落在绘图区左缘（不留空档）').toBeLessThanOrEqual(1);
    // 但**不能把标签裁掉**：那段留白被压住了，标签的左半截落在画布内才算对
    expect(r.plotInset, '绘图区左内缩要够放首标签的半截').toBeGreaterThan(0);
    expect(r.firstLabelCss, '首标签左缘不能跑到画布外（被裁）').toBeGreaterThanOrEqual(0);
  });

  test('磁吸 / 均量线 / 会话分隔线三个开关都真的生效', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);

    // 均量线：量图上多了两条线系列，关掉就没了
    const volumeSeries = () =>
      page.evaluate(() => (window as any).__page.stack.chartOf('volume').getOption().series.map((s: any) => s.id));
    expect(await volumeSeries()).toContain('v__ma5');
    expect(await volumeSeries()).toContain('v__ma10');

    // 会话分隔线：落在绘图区里的淡竖线
    const session = () =>
      page.evaluate(() => {
        const pg = (window as any).__page;
        const plot = pg.stack.chartOf('price').layout.plot;
        return Array.from(document.querySelectorAll('.session-layer i')).map((node) => ({
          left: parseFloat((node as HTMLElement).style.left),
          top: parseFloat((node as HTMLElement).style.top),
          height: parseFloat((node as HTMLElement).style.height),
          plot,
        }));
      });
    const lines = await session();
    expect(lines.length).toBeGreaterThanOrEqual(1);
    for (const line of lines) {
      expect(line.left).toBeGreaterThanOrEqual(line.plot.x);
      expect(line.left).toBeLessThanOrEqual(line.plot.x + line.plot.width);
      expect(line.height).toBeGreaterThan(line.plot.height);
    }

    // 磁吸：价签吸到这一根的开高低收上（关掉时是指针自己的价格）
    const at = await page.evaluate(() => {
      const pg = (window as any).__page;
      const host = document.getElementById('panes')!.getBoundingClientRect();
      const plot = pg.stack.chartOf('price').layout.plot;
      return {
        x: Math.round(host.left + pg.chromeOrigin.x + plot.x + plot.width * 0.7),
        y: Math.round(host.top + pg.chromeOrigin.y + plot.y + plot.height * 0.42),
      };
    });
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(200);

    await pickToolbar(page, 'display', 'data-display', 'magnet');
    // 勾完先把面板收起来：它还开着的时候正好盖在图上，指针移动落不到画布上（实测踩到）
    await page.keyboard.press('Escape');
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(200);
    const snapped = await page.evaluate(() => document.querySelector('.tag.price')!.textContent);
    expect(await page.evaluate(() => (window as any).__page.magnet)).toBe(true);
    // 磁吸的契约：价签吸到的必须是**这一根**的开高低收之一
    const prices = await page.evaluate(() => {
      const pg = (window as any).__page;
      const reading = pg.readout.read();
      return [reading.open, reading.high, reading.low, reading.close].map((value: number) =>
        ICETradingChart.formatPrice(value, 2)
      );
    });
    expect(prices).toContain(snapped);
    // 而且横线画在吸附价上（不是指针的 y 上）
    const snappedY = await page.evaluate(() => {
      const pg = (window as any).__page;
      const chart = pg.stack.chartOf('price');
      const reading = pg.readout.read();
      return ICETradingChart.priceToY(chart, Number(String(document.querySelector('.tag.price')!.textContent).replace(/,/g, '')), 0);
    });
    const tagTop = await page.evaluate(() => parseFloat((document.querySelector('.tag.price') as HTMLElement).style.top));
    expect(Math.abs(tagTop + 9 - snappedY)).toBeLessThanOrEqual(1);

    // 三个开关都能关掉（面板在勾选时保持展开，跟指标那组一个套路）
    await pickToolbar(page, 'display', 'data-display', 'volumeMa');
    await page.click('.ice-toolbar [data-item="display"] .ice-toolbar-panel [data-display="sessionLines"]');
    await page.waitForTimeout(300);
    expect(await volumeSeries()).not.toContain('v__ma5');
    expect((await session()).length).toBe(0);
  });

  test('盘面主题：一套 token 同时换图表 / 盘口 / 页面外壳，且能换回来', async ({ page }) => {
    const state = () =>
      page.evaluate(() => {
        const pg = (window as any).__page;
        const root = getComputedStyle(document.documentElement);
        const chart = pg.stack.chartOf('price');
        const book = document.querySelector('.ice-book') as HTMLElement | null;
        return {
          cssBackground: root.getPropertyValue('--bg').trim(),
          cssAccent: root.getPropertyValue('--accent').trim(),
          chartBackground: chart.norm.theme.backgroundColor,
          bookText: book ? book.style.getPropertyValue('--ice-book-text') : null,
        };
      });

    const dark = await state();
    expect(dark.cssBackground).toBe('#0b0e11');
    expect(dark.chartBackground, '图表主题也跟着 token（不用自己碰引擎 setTheme）').toBe('#0b0e11');
    expect(dark.bookText).toBeTruthy();

    await pickToolbar(page, 'display', 'data-theme', 'light');
    await page.waitForTimeout(600);

    const light = await state();
    expect(light.cssBackground, '页面外壳换了').toBe('#ffffff');
    expect(light.chartBackground, '图表画布底色换了（经 ice-chart 的主题桥推到引擎）').toBe('#ffffff');
    expect(light.bookText, '盘口文字色换了').not.toBe(dark.bookText);
    expect(light.cssAccent, '品牌色在两套盘面里保持一致').toBe(dark.cssAccent);

    // 换回来
    await pickToolbar(page, 'display', 'data-theme', 'dark');
    await page.waitForTimeout(600);
    expect((await state()).cssBackground).toBe('#0b0e11');
  });

  test('i18n：换语言后「库渲染的文案」与「页面自己的文案」一起换，且能换回来', async ({ page }) => {
    const state = () =>
      page.evaluate(() => ({
        lang: (window as any).__page.lang,
        // 库渲染的：盘口表头（目录 + 单位）
        bookHead: Array.from(document.querySelectorAll('.ice-book-head span')).map((node) => node.textContent),
        // 库渲染的：抬头那五个行名来自库的文案目录
        ohlcOpen: document.querySelector('[data-ohlc-label="open"]')!.textContent,
        // 页面自己的：静态标签 / 按钮 / 表格头 / 动态拼的档数
        mark: document.querySelector('[data-i18n="top.mark"]')!.textContent,
        buy: document.getElementById('o-buy')!.textContent,
        positionsTab: document.querySelector('[data-i18n="tab.positions"]')!.textContent,
        levels: document.getElementById('b-levels')!.textContent,
        // 盘口三态视图是**图标**：文字进 title / aria-label，本体没有文字
        bookViewTitles: Array.from(document.querySelectorAll('.book-tools button')).map((node) => node.getAttribute('title')),
        bookViewText: Array.from(document.querySelectorAll('.book-tools button')).map((node) => node.textContent!.trim()).join(''),
        bookViewAria: Array.from(document.querySelectorAll('.book-tools button')).map((node) => node.getAttribute('aria-label')),
        drawTitle: document.querySelector('.draw-tool')!.getAttribute('title'),
        intervalLabel: (window as any).__page.intervalLabel('5m'),
      }));

    const zh = await state();
    expect(zh.bookHead).toEqual(['价格 (USDT)', '数量 (SYN)', '合计 (SYN)']);
    expect(zh.ohlcOpen).toBe('开');
    expect(zh.mark).toBe('标记价格');
    expect(zh.buy).toBe('买入 / 做多');
    expect(zh.levels).toBe('10 档');
    expect(zh.bookViewText, '盘口三态视图是图标，按钮本体不该有文字').toBe('');
    expect(zh.bookViewTitles, '图标的中文名走 title 悬停可见').toEqual(['双向', '仅买', '仅卖']);
    expect(zh.bookViewAria, '无障碍名与 title 同源').toEqual(['双向', '仅买', '仅卖']);
    expect(zh.drawTitle).toBe('趋势线');
    expect(zh.intervalLabel).toBe('5分钟');

    await pickToolbar(page, 'display', 'data-lang', 'en');
    await page.waitForTimeout(600);

    const en = await state();
    expect(en.lang).toBe('en');
    expect(en.bookHead, '库：盘口表头').toEqual(['Price (USDT)', 'Size (SYN)', 'Total (SYN)']);
    expect(en.ohlcOpen, '库：抬头行名').toBe('Open');
    expect(en.mark, '页面：静态标签').toBe('Mark Price');
    expect(en.buy).toBe('Buy / Long');
    expect(en.positionsTab).toBe('Positions');
    expect(en.levels, '页面：动态拼的档数').toBe('10 levels');
    expect(en.bookViewTitles, '页面：盘口视图图标的提示也要换').toEqual(['Both', 'Bids', 'Asks']);
    expect(en.drawTitle).toBe('Trend line');
    expect(en.intervalLabel).toBe('5m');

    // 换回中文
    await pickToolbar(page, 'display', 'data-lang', 'zh');
    await page.waitForTimeout(600);
    expect((await state()).bookHead).toEqual(['价格 (USDT)', '数量 (SYN)', '合计 (SYN)']);
    expect((await state()).mark).toBe('标记价格');
  });

  test('只动数值轴不算「动过视窗」：纵向拖之后仍然跟盘', async ({ page }) => {
    await dragVertical(page, 'price', 160);
    const after = await snapshot(page);
    expect(after.follow, '纵向拖不改时间窗口，跟盘不该退出').toBe(true);
    expect(after.panes.price.last, '窗口还贴在最新一根上').toBe(after.newestKey);
    expect(after.visibleReal, '可见窗口里全是真实 K').toBe(after.panes.price.n);

    // 数值轴缩放同理：窗口窄了、但时间轴还是跟着最新一根走
    await wheelRuler(page, 'price', -120);
    const zoomed = await snapshot(page);
    expect(zoomed.follow).toBe(true);
    expect(zoomed.panes.price.last).toBe(zoomed.newestKey);
  });

  test('最新价被推出视野时：虚线不画，价签钉在价格轴的上/下沿', async ({ page }) => {
    await page.click('#btn-toggle');
    await page.waitForTimeout(200);
    // 锚在**离最新价更远的那一端**：连着放大之后，最新价必定被挤出绘图区
    const plan = await page.evaluate(() => {
      const pg = (window as any).__page;
      const chart = pg.stack.chartOf('price');
      const range = pg.visiblePriceRange();
      const last = pg.candles[pg.candles.length - 1].c;
      const anchorPrice = last - range.min >= range.max - last ? range.min : range.max;
      return { y: ICETradingChart.priceToY(chart, anchorPrice, 0), last, min: range.min, max: range.max };
    });
    const geo = await paneGeometry(page, 'price');
    await page.mouse.move(Math.round(geo.left + geo.plot.x + geo.plot.width + 12), Math.round(geo.top + plan.y));
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(250);

    const state = await page.evaluate(() => {
      const pg = (window as any).__page;
      const chart = pg.stack.chartOf('price');
      const plot = chart.layout.plot;
      const last = pg.candles[pg.candles.length - 1];
      const line = document.querySelector('.lastline') as HTMLElement;
      const tag = document.querySelector('.tag.last') as HTMLElement;
      return {
        plot: { y: plot.y, height: plot.height },
        priceY: ICETradingChart.priceToY(chart, last.c, 0),
        lineShown: getComputedStyle(line).display !== 'none',
        tagShown: getComputedStyle(tag).display !== 'none',
        tagCenter: parseFloat(tag.style.top) + tag.offsetHeight / 2,
      };
    });
    expect(
      state.priceY < state.plot.y || state.priceY > state.plot.y + state.plot.height,
      '先确认最新价真的在视野之外'
    ).toBe(true);
    expect(state.lineShown, '虚线不该画到别的 pane 上').toBe(false);
    expect(state.tagShown, '价签要留在价格轴上').toBe(true);
    // 价签以「钉住的那个 y」为中心，所以半个标签可能压在绘图区边上 —— 但必须留在**这一格**里
    expect(state.tagCenter).toBeGreaterThanOrEqual(state.plot.y - 2);
    expect(state.tagCenter).toBeLessThanOrEqual(state.plot.y + state.plot.height + 2);
  });

  test('缩放有上下限：最密 0.5px/根、最粗半幅一根；且不许凭空长出未来空位', async ({ page }) => {
    const start = await zoomState(page);

    // ① 探底：连缩 40 格
    await wheel(page, 40, +120);
    const out = await zoomState(page);
    expect(out.count, '缩小要真的生效').toBeGreaterThan(start.count);
    expect(out.spacing, '最密不许低于 0.5px/根').toBeGreaterThanOrEqual(0.5 - 1e-6);
    expect(out.count, '不得越过 minBarSpacing 对应的根数').toBeLessThanOrEqual(Math.floor(out.plotWidth / 0.5) + 1);
    // 右端不许长进未来空位：缩小时看到的是更多历史，不是一片空白
    expect(out.right, '缩小时右端不许越过最新一根').toBeLessThanOrEqual(out.newest + 1);
    // 三块 pane 依然同窗
    expect(out.aligned, '缩到底时三块 pane 仍要同窗').toBe(true);
    // x 轴标签不能糊成一条色带（糊了的话整条带子只有 1 段连续墨迹）
    expect(out.labelRuns, '轴标签要抽稀成多段，不是一条色带').toBeGreaterThan(3);

    // ② 探顶：连放 40 格
    await wheel(page, 40, -120);
    const back = await zoomState(page);
    expect(back.count, '放到底最少两根').toBeGreaterThanOrEqual(2);
    expect(back.spacing, '最粗不许超过半幅一根').toBeLessThanOrEqual(back.plotWidth / 2 + 1e-6);
    expect(back.aligned, '放到头时三块 pane 仍要同窗').toBe(true);
    expect(back.labelRuns).toBeGreaterThan(1);
  });

  /**
   * 实时行情链路（WS 客户端 + 多 topic 中枢）。
   *
   * 四条用例都盯**行为**，不盯实现：
   * ① 断线之后应用什么都不用做 —— 客户端自己退避重连、中枢自己重放全部订阅；
   * ② 一帧里推 60 条只叫醒页面一次（这是「高频推送不打满主线程」的全部意义）；
   * ③ 深度序列号跳号时报 `resync`，应用按契约重取快照，而不是接着画一本错账；
   * ④ 四条流各回各家（K 线 / 深度 / 仓位 / 成交），仓位还要真的走 store 落到持仓表。
   */
  test('行情链路：点一下行情状态 = 断线，客户端自动重连并重放全部订阅', async ({ page }) => {
    await page.waitForFunction(() => (window as any).__page.feedState === 'open');
    const before = await page.evaluate(() => {
      const pg = (window as any).__page;
      return { keys: pg.feed.keys().length, seq: pg.feed.data(pg.depthKey).book().seq };
    });
    expect(before.keys, '四条 topic 都订阅上了').toBe(4);

    // 脚注那个状态点就是「模拟断线」的入口（真实场景是网络 / 服务端断流）
    await page.click('#s-feed');
    await page.waitForFunction(() => (window as any).__page.feedState === 'reconnecting');
    expect(await page.textContent('#s-feed'), '状态点要如实反映重连中').toContain('重连中');

    // 应用侧一行重连代码都没有：等它自己回来
    await page.waitForFunction(() => (window as any).__page.feedState === 'open', null, { timeout: 10_000 });
    const after = await page.evaluate(() => {
      const pg = (window as any).__page;
      const subs = pg.market.socket.sent
        .map((raw: string) => JSON.parse(raw))
        .filter((message: any) => message.op === 'sub')
        .map((message: any) => message.ch);
      return {
        subs,
        keys: pg.feed.keys().length,
        chip: document.getElementById('s-feed')!.textContent,
        levels: pg.feed.data(pg.depthKey).book().bids.length,
        depth: pg.constructor.BOOK_DEPTH,
        seq: pg.feed.data(pg.depthKey).book().seq,
      };
    });
    expect(after.subs.sort(), '重连后四条订阅都重放了').toEqual(['depth', 'kline', 'positions', 'trade']);
    expect(after.keys).toBe(4);
    expect(after.chip).toContain('已连接');
    // 盯的是「订阅即回快照」：簿子必须被填满。注意**存储深度 ≠ 显示档数** ——
    // 存储要留原始档位（聚合精度是在它上面做的），盘口只显示十档。
    expect(after.levels, '重连后簿子立刻回满（订阅即回快照）').toBe(after.depth);

    // 链路真的活了：深度 store 的序列号还在往前走（只有客户端收到并应用了才会动）
    await page.waitForTimeout(1500);
    const seqLater = await page.evaluate(() => (window as any).__page.feed.data((window as any).__page.depthKey).book().seq);
    expect(seqLater, '重连之后增量照旧在跑').toBeGreaterThan(after.seq);
    expect(seqLater).toBeGreaterThan(before.seq);
  });

  test('按帧合并：一帧里推 60 条 K 线，页面只被叫醒一次', async ({ page }) => {
    await page.waitForFunction(() => (window as any).__page.feedState === 'open');
    const result = await page.evaluate(async () => {
      const pg = (window as any).__page;
      pg.running = false; // 这一帧只由我们造数据，别让页面的定时器插进来
      await new Promise((resolve) => setTimeout(resolve, 80));
      pg.__batches = [];
      const original = pg.onMarketData.bind(pg);
      pg.onMarketData = (changes: unknown[]) => {
        pg.__batches.push(changes.length);
        return original(changes);
      };
      const last = pg.candles[pg.candles.length - 1];
      for (let i = 0; i < 60; i += 1) {
        pg.market.pushCandle(
          {
            at: last.at,
            x: last.x,
            o: last.o,
            h: Math.max(last.h, last.c + (i + 1) * 0.1),
            l: Math.min(last.l, last.c - 0.1),
            c: last.c + (i + 1) * 0.1,
            v: last.v + i,
          },
          false
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      const batches = pg.__batches.slice();
      const close = pg.candles[pg.candles.length - 1].c;
      const base = last.c;
      pg.running = true;
      return { batches, close, base };
    });
    expect(result.batches, '60 条推送合并成一次通知').toEqual([1]);
    expect(result.close, '通知只来一次，但 store 里是最后那一条').toBeCloseTo(result.base + 6, 5);
  });

  test('深度 topic：序列号跳号 → resync → 按契约重取快照', async ({ page }) => {
    await page.waitForFunction(() => (window as any).__page.feedState === 'open');
    const result = await page.evaluate(async () => {
      const pg = (window as any).__page;
      const store = pg.feed.data(pg.depthKey);
      const before = pg.depthSeq;
      const resyncs = pg.feedResyncs;
      // 网关「漏掉」一个序列号：prevSeq 与 store 手里的对不上
      pg.depthSeq += 2;
      pg.market.socket.push({
        ch: 'depth',
        sym: pg.symbol,
        data: { type: 'diff', seq: pg.depthSeq, prevSeq: pg.depthSeq - 1, bids: [], asks: [] },
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
      const book = store.book();
      return {
        before,
        resyncs,
        chip: document.getElementById('s-feed')!.textContent,
        chipTitle: document.getElementById('s-feed')!.getAttribute('title'),
        after: pg.depthSeq,
        seq: book.seq,
        hint: document.getElementById('s-hint')!.textContent,
        levels: book.bids.length,
        depth: pg.constructor.BOOK_DEPTH,
        bid: book.bids[0].price,
        ask: book.asks[0].price,
      };
    });
    expect(result.chipTitle, '跳号要留下来路，别悄悄错下去').toContain('跳号');
    const resyncCount = Number(/⟳(\d+)/.exec(result.chip)?.[1] || '0');
    expect(resyncCount, '链路健康计数 +1，显示在行情那一格').toBeGreaterThanOrEqual(result.resyncs + 1);
    expect(result.after, '应用重取了快照（网关又发了一条）').toBeGreaterThan(result.before + 2);
    expect(result.seq, 'store 认下了新快照').toBeGreaterThan(result.before + 2);
    expect(result.levels, '重取后 store 仍留满原始档位（聚合精度要用它）').toBe(result.depth);
    expect(result.bid, '买一必须低于卖一（只 upsert 不删除就会穿价）').toBeLessThan(result.ask);
    // 链路自己的事不抢脚注那一行（那儿是手势 / 下单反馈的位置）
    expect(result.hint, '内部链路事件不写 setHint').not.toContain('跳号');
  });

  test('多 topic 分流：四条流各回各家，仓位从 store 落到持仓表', async ({ page }) => {
    await page.waitForFunction(() => (window as any).__page.feedState === 'open');
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => {
      const pg = (window as any).__page;
      return {
        keys: pg.feed.keys().slice().sort(),
        bids: pg.bookData.bids.length,
        asks: pg.bookData.asks.length,
        depth: pg.constructor.BOOK_DEPTH,
        trades: pg.feed.data(pg.tradeKey).list.length,
        positions: pg.feed.data(pg.positionsKey).list().length,
        rows: document.querySelectorAll('#positions tr').length,
      };
    });
    expect(before.keys).toEqual(['depth:SYNUSDT', 'kline:SYNUSDT:5m', 'positions:account', 'trade:SYNUSDT']);
    // 应用把**原始档位**整份交给盘口组件（并成十档是组件的事），所以这里是存储深度、不是 10
    expect([before.bids, before.asks], '盘口数据来自深度 store').toEqual([before.depth, before.depth]);
    expect(before.trades, '成交来自页面自己写的那条 topic').toBeGreaterThan(0);
    expect(before.positions).toBe(0);
    expect(before.rows, '没有仓位时只有那条「暂无持仓」').toBe(1);

    // 开一笔仓：页面只是「告诉网关」，账户是什么样由仓位 topic 推回来
    await page.evaluate(() => {
      const pg = (window as any).__page;
      pg.applyFill('long', pg.price, 2, 10);
      pg.paintAll();
    });
    const after = await page.evaluate(() => {
      const pg = (window as any).__page;
      return { store: pg.feed.data(pg.positionsKey).list(), row: document.querySelector('#positions tr')!.textContent };
    });
    expect(after.store).toHaveLength(1);
    expect(after.store[0].side).toBe('long');
    expect(after.store[0].entryPrice).toBeGreaterThan(0);
    expect(after.row, '持仓表画的是 store 里的那一笔').toContain('多');
  });

  test('盘口：深度条与「合计」同源（从中间价往外单调变长），聚合到任何步长都仍是十档', async ({ page }) => {
    await page.waitForFunction(() => (window as any).__page.feedState === 'open');
    await page.waitForTimeout(300);

    const readBook = () =>
      page.evaluate(() => {
        const side = (name: string) =>
          Array.from(document.querySelectorAll(`.ice-book-side[data-side="${name}"] .ice-book-row`))
            .filter((row) => (row as HTMLElement).style.display !== 'none')
            .map((row) => ({
              total: Number((row.querySelector('.ice-book-tt')!.textContent || '0').replace(/,/g, '')),
              width: Number(((row.querySelector('.ice-book-depth') as HTMLElement).style.width || '0').replace('%', '')),
            }));
        return { asks: side('ask'), bids: side('bid') };
      });

    const book = await readBook();
    expect([book.asks.length, book.bids.length], '盘口默认每侧十档').toEqual([10, 10]);
    /**
     * 核心回归：条的宽度 = 本行「合计」÷ **两侧**合计的最大值。
     *
     * 两个方向都要守住：① 旧实现按**单档量**归一，会画出「最优价那一档比最远档还长」；
     * ② 中间那版按**每侧各自**归一，会把「买卖失衡」抹平成两侧各有一条满格 ——
     * 分母必须两侧共用（对着真实盘口逐行实测过）。
     */
    const widthsOf = (snap: { asks: { width: number }[]; bids: { width: number }[] }) =>
      [...snap.asks, ...snap.bids].map((row) => row.width);
    const depthBase = Math.max(book.asks[0].total, book.bids[book.bids.length - 1].total);
    for (const row of [...book.asks, ...book.bids]) {
      expect(Math.abs(row.width - (row.total / depthBase) * 100), '深度条要与该行「合计」同比').toBeLessThanOrEqual(2);
    }
    expect(Math.max(...widthsOf(book)), '两侧加起来最厚的那一档才是满格').toBe(100);

    // 聚合精度：每个步长都必须还是十档。源簿只留十档时，聚到 5 / 10 会塌成 2~3 行
    // （看上去像组件坏了，其实是应用侧把原始档位提前截断了 —— 实测踩过）。
    for (const step of ['1', '5', '10']) {
      await page.selectOption('#b-step', step);
      await page.waitForTimeout(400);
      const aggregated = await readBook();
      expect([aggregated.asks.length, aggregated.bids.length], `聚合步长 ${step} 时仍要满十档`).toEqual([10, 10]);
      expect(Math.max(...widthsOf(aggregated)), `聚合步长 ${step} 时仍有满格的一档`).toBe(100);
    }
    await page.selectOption('#b-step', '0');
  });

  test('盘口买卖对称：两侧完整档数相同、内容不溢出容器；单侧视图吃满高度', async ({ page }) => {
    const read = () =>
      page.evaluate(() => {
        const host = document.getElementById('order-book')!;
        const sides = Array.from(host.querySelectorAll<HTMLElement>('.ice-book-side'));
        const fullRows = (side: HTMLElement) => {
          const sideRect = side.getBoundingClientRect();
          return Array.from(side.querySelectorAll<HTMLElement>('.ice-book-row'))
            .filter((row) => row.style.display !== 'none')
            .filter((row) => {
              const box = row.getBoundingClientRect();
              return box.top >= sideRect.top - 0.5 && box.bottom <= sideRect.bottom + 0.5;
            }).length;
        };
        const heightOf = (el: Element | null) => (el ? (el as HTMLElement).getBoundingClientRect().height : 0);
        return {
          heights: sides.map((el) => el.style.height),
          full: sides.map((el) => (el.style.display === 'none' ? null : fullRows(el))),
          content:
            heightOf(host.querySelector('.ice-book-head')) +
            heightOf(host.querySelector('.ice-book-mid')) +
            sides.reduce((sum, el) => sum + heightOf(el), 0),
          host: host.clientHeight,
        };
      });

    const both = await read();
    // 改前是「十档卖盘先排满、买盘只剩 3 档」——买卖必须对称，且两侧都是整数行（不许留半行）
    expect(both.full[0], '双向视图两侧完整档数要相同').toBe(both.full[1]);
    expect(both.full[0]!, '两个方向都得真的排上档').toBeGreaterThan(1);
    expect(both.content, '内容不许溢出盘口容器（溢出会让买盘被容器再裁一刀）').toBeLessThanOrEqual(both.host + 1);

    // 单侧视图：可见的那一侧吃满高度，十档全给（改前因为取样取到被隐藏的行，高度根本不更新）
    await page.click('.book-tools [data-book-view="bids"]');
    await page.waitForTimeout(400);
    const bids = await read();
    expect(bids.full[1], '仅买时买盘要吃满高度').toBeGreaterThan(both.full[1]!);
    expect(bids.content, '单侧视图同样不许溢出').toBeLessThanOrEqual(bids.host + 1);
    await page.click('.book-tools [data-book-view="both"]');
  });

  test('图表视图切换：基本版 ↔ 深度图（副图收起、深度图吃满高度、切回不重建）', async ({ page }) => {
    const read = () =>
      page.evaluate(() => {
        const pg = (window as any).__page;
        const ids = ['price', 'volume', 'indicator', 'depth'];
        const depth = pg.stack.chartOf('depth');
        return {
          view: pg.chartView,
          visible: ids.filter((id) => pg.stack.isPaneVisible(id)),
          priceHeight: Math.round(pg.stack.holderOf('price').getBoundingClientRect().height),
          depthHeight: Math.round(pg.stack.holderOf('depth').getBoundingClientRect().height),
          xType: depth.option.xAxis && depth.option.xAxis.type,
          depthPoints: (depth.option.series || []).reduce((sum: number, s: any) => sum + ((s.data || []).length), 0),
        };
      });

    const basic = await read();
    expect(basic.visible, '默认是基本版：K 线 + 量 + 指标').toEqual(['price', 'volume', 'indicator']);
    expect(basic.depthHeight, '深度那块默认收起').toBe(0);

    await page.click('#view-switch [data-view="depth"]');
    await page.waitForTimeout(900);
    const depth = await read();
    expect(depth.visible, '深度图里副图全收起').toEqual(['depth']);
    // 深度图的横轴是**价格（数值轴）**，纵轴是累计量 —— 这也是它必须独立成一块 pane 的原因：
    // 主图是 primary，option 会被 toTradingOption 套上 K 线的量程与类目轴（实测画出来全空）
    expect(depth.xType).toBe('linear');
    expect(depth.depthPoints, '买 / 卖两条面积都拿到数据').toBeGreaterThan(100);
    expect(depth.depthHeight, '深度图吃满整块（比基本版里的主图高）').toBeGreaterThan(basic.priceHeight);

    await page.click('#view-switch [data-view="basic"]');
    await page.waitForTimeout(900);
    const back = await read();
    expect(back.visible, '切回来三块都还在').toEqual(['price', 'volume', 'indicator']);
    expect(back.priceHeight, '主图高度回到原样 —— 说明是藏/显，不是重建 pane 栈').toBe(basic.priceHeight);
  });
});
