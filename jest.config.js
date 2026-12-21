
module.exports = {
  testEnvironment: 'jsdom',
  testMatch: ['**/tests/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: { '^.+\.(ts|js)$': 'babel-jest' },
  setupFiles: ['<rootDir>/tests/setup/canvas-env.ts'],
  collectCoverageFrom: ['src/**/*.ts'],
  coverageReporters: ['text-summary', 'lcov'],
  /**
   * 覆盖率门禁（2026-12-21 立；只许上调）：基线为当时实测
   * 语句 87.3 / 分支 72.85 / 函数 93.14 / 行 92.13，四舍五入向下取整留一点波动余量。
   * `npm run verify` 已带 `--coverage`，低于门槛直接失败。
   */
  coverageThreshold: {
    global: {
      statements: 87,
      branches: 72,
      functions: 93,
      lines: 92,
    },
  },
};
