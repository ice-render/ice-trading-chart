/**
 * 盘面上反复出现的**派生读数**。
 *
 * 单独成模块的理由：同一个量在抬头与图例里各算一次是事故高发区 —— 两边口径漂了很难看出来，
 * 所以口径只留一处，两边都调这里。
 */

/**
 * 振幅（%）=（高 − 低）÷ 基准 × 100。
 *
 * 基准取谁：**K 线图例用这一根的开盘价、24h 抬头用区间最低价** —— 两处都对着真实盘面反算过
 * （实测 1546.7 ÷ 84,433 = 1.83%）。结果恒为正，要不要带符号由调用方定（盘面里不带）。
 */
export function amplitudePct(high: number, low: number, base: number): number {
  if (!isFinite(high) || !isFinite(low) || !isFinite(base) || base === 0) return 0;
  return ((high - low) / base) * 100;
}
