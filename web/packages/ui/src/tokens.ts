/**
 * 设计令牌的 TypeScript 入口。
 *
 * 只暴露 CSS 变量名，不复制具体色值：主题切换与站点换肤只需覆盖 tokens.css 中的变量，
 * 组件和业务代码不需要改动。
 */
export const tokens = {
  color: {
    bg: 'var(--cms-color-bg)',
    surface: 'var(--cms-color-surface)',
    text: 'var(--cms-color-text)',
    textMuted: 'var(--cms-color-text-muted)',
    primary: 'var(--cms-color-primary)',
    primaryHover: 'var(--cms-color-primary-hover)',
    primaryContrast: 'var(--cms-color-primary-contrast)',
    border: 'var(--cms-color-border)',
    danger: 'var(--cms-color-danger)',
    focus: 'var(--cms-color-focus)',
  },
  space: {
    xs: 'var(--cms-space-1)',
    sm: 'var(--cms-space-2)',
    md: 'var(--cms-space-3)',
    lg: 'var(--cms-space-4)',
    xl: 'var(--cms-space-5)',
    xxl: 'var(--cms-space-6)',
  },
  radius: {
    sm: 'var(--cms-radius-sm)',
    md: 'var(--cms-radius-md)',
    full: 'var(--cms-radius-full)',
  },
  font: {
    family: 'var(--cms-font-family)',
    sizeSm: 'var(--cms-font-size-sm)',
    sizeMd: 'var(--cms-font-size-md)',
    sizeLg: 'var(--cms-font-size-lg)',
    sizeXl: 'var(--cms-font-size-xl)',
  },
  shadow: {
    sm: 'var(--cms-shadow-sm)',
    md: 'var(--cms-shadow-md)',
  },
  lineHeight: 'var(--cms-line-height)',
} as const

export type DesignTokens = typeof tokens
