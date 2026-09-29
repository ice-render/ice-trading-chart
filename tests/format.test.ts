import { formatPct, formatPctFixed } from '../src/format';

describe('formatPctFixed（定宽百分比）', () => {
  it('固定两位小数、不去尾随零 —— 与 formatPct 的唯一区别就在这', () => {
    expect(formatPct(1.2)).toBe('+1.2%');
    expect(formatPctFixed(1.2)).toBe('+1.20%');
    expect(formatPctFixed(-1.05)).toBe('-1.05%');
  });

  it('signed: false 时正数不带符号（振幅是恒正量，带 + 没有意义）', () => {
    expect(formatPctFixed(1.832, false)).toBe('1.83%');
    expect(formatPctFixed(-1.05, false)).toBe('-1.05%');
  });

  it('非有限值给占位符，不抛也不写 NaN', () => {
    expect(formatPctFixed(NaN)).toBe('-');
    expect(formatPctFixed(Infinity)).toBe('-');
  });
});
