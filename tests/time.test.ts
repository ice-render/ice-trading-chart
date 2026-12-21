import { createSessionCalendar, createTimeFormatter, formatMarketTime } from '../src/time';

describe('时间工具（时区感知的格式化 / 会话日历）', () => {
  const ts = Date.UTC(2026, 11, 20, 16, 30, 45); // 2026-12-20 16:30:45 UTC（周日）

  it('formatMarketTime：按 mode 输出日期 / 时间 / 日期时间 / 完整', () => {
    expect(formatMarketTime(ts, 'date', { timezone: 'UTC' })).toBe('2026-12-20');
    expect(formatMarketTime(ts, 'time', { timezone: 'UTC' })).toBe('16:30');
    expect(formatMarketTime(ts, 'datetime', { timezone: 'UTC' })).toBe('2026-12-20 16:30');
    expect(formatMarketTime(ts, 'full', { timezone: 'UTC' })).toBe('2026-12-20 16:30:45');
  });

  it('时区换算：上海 +8、纽约 -5（12 月）', () => {
    expect(formatMarketTime(ts, 'datetime', { timezone: 'Asia/Shanghai' })).toBe('2026-12-21 00:30');
    expect(formatMarketTime(ts, 'datetime', { timezone: 'America/New_York' })).toBe('2026-12-20 11:30');
  });

  it('12 小时制与非法输入', () => {
    const out = formatMarketTime(ts, 'time', { timezone: 'UTC', hour12: true, locale: 'en-US' });
    expect(out).toContain('4:30');
    expect(out).toContain('PM');
    expect(formatMarketTime('not-a-date', 'date')).toBe('');
    // 非法时区退回本地，不抛错
    expect(formatMarketTime(ts, 'date', { timezone: 'Bad/Zone' })).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('createTimeFormatter：四种模式绑定同一套时区/时制', () => {
    const f = createTimeFormatter({ timezone: 'Asia/Shanghai' });
    expect(f.date(ts)).toBe('2026-12-21');
    expect(f.time(ts)).toBe('00:30');
    expect(f.datetime(ts)).toBe('2026-12-21 00:30');
    expect(f.full(ts)).toBe('2026-12-21 00:30:45');
  });

  it('格式化器缓存：非法时区 / locale 的结果不污染正常时区（同一参数重复调用稳定）', () => {
    expect(formatMarketTime(ts, 'date', { timezone: 'Bad/Zone' })).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatMarketTime(ts, 'date', { timezone: 'Bad/Zone', locale: 'zh-CN' })).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatMarketTime(ts, 'datetime', { timezone: 'UTC' })).toBe('2026-12-20 16:30');
    expect(formatMarketTime(ts, 'datetime', { timezone: 'Asia/Shanghai' })).toBe('2026-12-21 00:30');
    const f = createTimeFormatter({ timezone: 'America/New_York', hour12: true, locale: 'en-US' });
    const first = f.time(ts);
    expect(first).toContain('11:30');
    expect(f.time(ts)).toBe(first);
    expect(f.full(ts)).not.toBe(formatMarketTime(ts, 'time', { timezone: 'America/New_York' }));
  });

  it('会话日历：时段边界、周末、节假日', () => {
    const calendar = createSessionCalendar({
      timezone: 'Asia/Shanghai',
      open: '09:30',
      close: '15:00',
      holidays: ['2026-12-21'],
    });
    // 2026-12-21 周一 10:00 上海，但在节假日里
    const holiday = new Date('2026-12-21T02:00:00Z');
    expect(calendar.stateAt(holiday).session).toBe('holiday');
    expect(calendar.isOpen(holiday)).toBe(false);

    // 2026-12-22 周二：09:29 未开、09:30 开、14:59 开、15:00 收
    expect(calendar.isOpen(new Date('2026-12-22T01:29:00Z'))).toBe(false);
    expect(calendar.isOpen(new Date('2026-12-22T01:30:00Z'))).toBe(true);
    expect(calendar.isOpen(new Date('2026-12-22T06:59:00Z'))).toBe(true);
    expect(calendar.isOpen(new Date('2026-12-22T07:00:00Z'))).toBe(false);

    // 2026-12-20 11:00 上海（周日）→ 休市
    const sunday = calendar.stateAt(new Date('2026-12-20T03:00:00Z'));
    expect(sunday.session).toBe('closed');
    expect(sunday.weekday).toBe(0);
  });

  it('默认日历：全天 24h、周一到周五', () => {
    const calendar = createSessionCalendar({ timezone: 'UTC' });
    expect(calendar.isOpen(new Date('2026-12-22T03:00:00Z'))).toBe(true); // 周二
    expect(calendar.isOpen(new Date('2026-12-19T03:00:00Z'))).toBe(false); // 周六
  });
});
