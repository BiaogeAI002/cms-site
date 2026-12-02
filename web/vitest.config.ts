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
    ],
    passWithNoTests: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      // blocks 是本里程碑的协议与渲染核心；ui 的令牌与 Button 一起纳入门槛，
      // 便于 CI 轨道统一执行 pnpm test:coverage 而不必维护第二套配置。
      include: ['packages/blocks/src/**/*.{ts,vue}', 'packages/ui/src/**/*.{ts,vue}'],
      exclude: ['**/__tests__/**', '**/*.d.ts'],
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
