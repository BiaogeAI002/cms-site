"""CMS 领域模块。

模块化单体边界：
- `content`：站点、频道、页面、文章、标签、导航的聚合与仓储；
- `composition`：区块协议、区块 schema 注册与页面装配；
- `media`：媒体上传、类型校验、元数据与引用；
- `publishing`：发布批次、快照、outbox/job_runs 租约 worker、预览令牌、sitemap/redirect。

模块之间通过应用服务接口协作，禁止跨模块直接访问对方的表。
"""
