# Workers Builds 绑定已有 D1 和 KV

在 Cloudflare 控制台打开 `cloud-mail` 的 **Settings → Build**，在下一次自动部署前设置以下各项。

| 设置 | 值 |
| --- | --- |
| 生产分支 | `main` |
| Root directory | `/mail-worker` |
| Build command | 留空 |
| Deploy command | `pnpm run deploy:workers-builds` |
| Build variable `D1_DATABASE_ID` | 已有 `cloud-mail` D1 数据库的 UUID，格式为 8-4-4-4-12 位十六进制 |
| Build variable `KV_NAMESPACE_ID` | 已有 KV 命名空间 ID，32 位十六进制 |

从原有资源的详情页复制 ID，可以将这两个构建变量标记为 secret，以便在构建日志中遮盖其值。应用仍通过 `db`、`kv` 访问原有数据。运行时的 `admin`、`domain`、`jwt_secret` 在 **Settings → Variables and Secrets** 管理。

部署入口在 Wrangler 读取配置前生成 `wrangler.workers-builds.json`，从 `mail-worker/wrangler.toml` 保留已有配置，并显式声明 `db` 和 `kv`。两项 ID 的格式均通过检查后才启动 Wrangler，同时关闭自动资源建置。部署仍使用原有的 Wrangler 前端构建步骤。

如生产 Worker 还有在控制台配置的 R2 或其他资源绑定，请在生产模板声明对应绑定并核对部署差异。GitHub Actions 仍使用其独立的部署入口和 [配置方式](github-action.md)。

部署后在 **Deployments** 中确认对应提交的版本正在承接生产流量，再检查该版本的绑定。也可通过 [Cloudflare 的版本详情 GET 接口](https://developers.cloudflare.com/api/workers/legacy/scripts/versions/methods/get/) 读取 `result.resources.bindings`，确认 `db` 是原 D1，`kv` 是原 KV，且资源 ID 分别匹配两个构建变量。这项检查无需访问邮件或数据库。

已初始化的实例还可用公开的 `GET /api/setting/websiteConfig` 做健康检查，成功时 HTTP 状态和响应 JSON 的 `code` 均为 `200`。首次读取可能触发应用自动初始化，严格只读时使用上面的版本绑定检查。
