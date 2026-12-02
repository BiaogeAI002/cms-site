"""区块装配领域（M1 实现）。

区块协议固定为 `{type, schema_version, config, slots}`：
- `type` 对应注册表中的组件类型，未知类型禁止保存；
- `schema_version` 决定 config 的 JSON Schema，不兼容版本必须升级后保存；
- `slots` 承载嵌套区块，槽位允许的类型由区块 schema 声明。

首版不允许自定义 HTML/JS 区块，所有组件配置均受 schema 约束。
"""
