## Github Action 部署

**配置 Github 仓库**

1. Fork 或克隆 Cloud Mail 仓库。 [上游仓库](https://github.com/maillab/cloud-mail)
2. 进入您的 GitHub 仓库设置
3. 转到 Settings → Secrets and variables → Actions → New Repository secrets
4. 添加以下 Secrets：

| Secret 名称             | 必需 | 用途                                                  |
| ----------------------- | :--: | ----------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  |  ✅  | Cloudflare API 令牌（需要 Workers 和相关资源权限）    |
| `CLOUDFLARE_ACCOUNT_ID` |  ✅  | Cloudflare 账户 ID                                    |
| `D1_DATABASE_ID`        |  ❌  | 已有 D1 的 ID。留空时由工作流查找或创建数据库。          |
| `KV_NAMESPACE_ID`       |  ❌  | 已有 KV 的 ID。留空时由工作流查找或创建命名空间。        |
| `R2_BUCKET_NAME`        |  ❌  | 已有 R2 存储桶的名称。                                    |
| `DOMAIN`                |  ✅  | 您要用于邮件服务的域名（例如 `["xx.xx"]，多域名用,分隔`）        |
| `ADMIN`                 |  ✅  | 您的管理员邮箱地址（例如 `admin@example.com`）      |
| `JWT_SECRET`            |  ✅  | 用于生成和验证 JWT 的随机长字符串                     |
| `PASSWORD`              |  首次安装  | 配置邮箱的管理员初始密码，已有管理员账号时可留空。        |
| `CUSTOM_DOMAIN`         |  ❌  | Worker 的自定义域名。                                    |
| `EMAIL` 或 `CF_EMAIL`   |  ❌  | 启用 Cloudflare 发信绑定。                                |

---

**获取 Cloudflare API 令牌**

1. 访问 [Cloudflare Dashboard](https://dash.cloudflare.com/profile/api-tokens)
2. 创建新的 API 令牌
3. 选择"编辑 Cloudflare Workers"模板，并参照下表添加相应权限
   ![dc2e1dc8dcd217644759c46c6c705de1](https://i.miji.bid/2025/07/07/dc2e1dc8dcd217644759c46c6c705de1.png)
4. 保存令牌并复制到 GitHub Secrets 中的 `CLOUDFLARE_API_TOKEN`

**获取 Cloudflare 账户 ID**
1. 账户 ID 可以在 Cloudflare 仪表盘的账户设置中找到。
2. 复制到 GitHub Secrets 中的 `CLOUDFLARE_ACCOUNT_ID`

**运行工作流**
1. 在 Actions 页面手动运行工作流。部署成功后，工作流使用自定义域名或部署返回的 Worker 地址调用数据库初始化。
2. 自动同步上游可使用bot或者手动点击Sync Upstream按钮。
