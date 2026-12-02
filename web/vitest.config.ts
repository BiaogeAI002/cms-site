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
  },
})
