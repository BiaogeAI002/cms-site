# @cms/api-client

契约类型生成骨架。类型只从仓库根 `contracts/openapi.lock.json` 生成，不手写接口结构。

## 命令

在 `web/` 目录执行：

```bash
pnpm generate:api   # 生成类型到 src/generated/schema.ts
pnpm check:api      # 校验生成类型与锁文件零漂移（供 CI 使用）
```

等价于：

```bash
pnpm --filter @cms/api-client generate
pnpm --filter @cms/api-client generate:check
```

## 行为

- 锁文件不存在：打印清晰提示，保留已提交的 stub 类型 `src/generated/schema.ts`，退出码 0，typecheck 与构建不受影响。
- 锁文件存在：用 `openapi-typescript` 生成类型并覆盖 stub；`--check` 模式下只比较不写入，有漂移时退出码 1。
- 自定义契约路径：设置环境变量 `CMS_OPENAPI_LOCK=/path/to/openapi.lock.json`。

## 边界

- M0 不封装请求，不连接后端；只导出 `paths` / `components` / `operations` 类型。
- M2 增加请求封装时必须携带会话 Cookie 与写请求的 `X-CSRF-Token`，错误按契约统一错误响应解析。
- 生成文件已加入 ESLint 忽略列表；不要手工编辑 `src/generated/schema.ts`。
