import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    include: [
      'packages/*/src/__tests__/**/*.test.ts',
      'admin/src/**/*.test.ts',
      'site/src/**/*.test.ts',
      'site/scripts/**/*.test.mjs',
    ],
    // 与 ci-gates 一致：找不到测试必须以非 0 退出，不能用 0 掩盖 include 配错。
    passWithNoTests: false,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      // blocks/ui 是协议与设计系统核心；admin 的页面/文章编辑器、媒体库与列表
      // 是 M2 业务，一并纳入 line/branch 90% 门槛，避免只测组件包而漏掉页面编排逻辑。
      include: [
        'packages/blocks/src/**/*.{ts,vue}',
        'packages/ui/src/**/*.{ts,vue}',
        'admin/src/**/*.{ts,vue}',
        'site/src/**/*.{ts,vue}',
      ],
      // 测试文件与入口 bootstrap 不计入业务覆盖率；client 入口只负责挂载/hydration。
      exclude: [
        '**/__tests__/**',
        '**/*.d.ts',
        '**/*.test.ts',
        'admin/src/main.ts',
        'site/src/entry-client.ts',
      ],
      reporter: ['text', 'json', 'json-summary', 'lcov', 'html'],
      reportsDirectory: './coverage',
      thresholds: {
        lines: 90,
        branches: 90,
        functions: 90,
        statements: 90,
      },
    },
  },
})
