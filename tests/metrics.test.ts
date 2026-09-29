import { amplitudePct } from '../src/metrics';

describe('amplitudePct（振幅）', () => {
  it('（高 − 低）÷ 基准 × 100 —— 对着真实盘面反算过的那条口径', () => {
    // 真实盘面：开 84,433.0 / 高 84,966.8 / 低 83,420.1 → 振幅 1.83%
    expect(amplitudePct(84966.8, 83420.1, 84433)).toBeCloseTo(1.83, 1);
  });

  it('基准为 0 或非有限值 → 0（既不抛也不给 NaN）', () => {
    expect(amplitudePct(10, 5, 0)).toBe(0);
    expect(amplitudePct(NaN, 5, 10)).toBe(0);
    expect(amplitudePct(10, 5, Infinity)).toBe(0);
  });
});
