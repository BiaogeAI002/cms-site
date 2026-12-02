# @cms/ui

设计令牌与基础组件。M0 只有 `Button`，用于验证令牌、组件测试与跨应用引用方式。

## 使用

```ts
import '@cms/ui/tokens.css'
import { Button, tokens } from '@cms/ui'
```

- 令牌：`src/tokens.css` 定义 CSS 变量，`src/tokens.ts` 导出同名 `var(--cms-*)` 引用，二者必须同步。
- 组件：`src/components/Button.vue`。props 为 `variant`（primary/secondary/ghost）、`size`（sm/md）、`type`、`disabled`，点击时抛出 `click` 事件。
- 测试：`pnpm test`（仓库根 `web/` 执行）；Vitest + @vue/test-utils。
