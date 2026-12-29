# 在 ChatGPT 接收新邮件通知

在 ChatGPT 的插件页重新扫描 Cloud Mail 的 `/mcp`，确认事件列表里出现 `mail.received`。原有 Token 和 OAuth 连接都能用。打开可使用该插件的云端对话。桌面端需要开启 Work Cloud。具体支持范围见 [OpenAI 的 MCP Events 说明](https://developers.openai.com/plugins/build/mcp-events)。

> 请用 mailboxes 列出我授权的邮箱。只订阅工作邮箱的新邮件，有新邮件时提醒我，未经我同意不要回复。

每次订阅选一个 `accountId`。通知只含邮箱编号和邮件编号。ChatGPT 如需查看邮件，可以按授权范围另行读取。请勿在对话里粘贴密钥或回调地址。要取消时说「停止提醒我工作邮箱的新邮件」。也可以在 Cloud Mail 的「AI 智能体」中移除邮箱或断开连接。

## 站长配置

沿用现有 D1、KV、MailHub 和定时清理。第一次请求自动升级 D1。无需新建数据库、队列或定时任务。启用通知还需要一个由站长控制的 HTTPS 转发服务和两项 Worker 配置。未配置时订阅返回 `unavailable`，原有收信、网页通知和资源订阅照常使用。

1. 在受信任的 Node.js 24.2+ 主机上保留 `mail-worker/scripts/event-relay.mjs` 和相对路径下的 `mail-worker/src/agent/event-url.js`。生成至少 32 个随机字节，编码为 Base64，作为两端相同的 `mcp_events_key`。通过密钥管理器分别注入服务环境变量和 Worker Secret。不要写进仓库或复用登录密钥。
2. 从仓库根目录运行 `node mail-worker/scripts/event-relay.mjs`，服务只监听 `127.0.0.1:8789`。在同机 HTTPS 反向代理上仅转发 `POST /deliver`，保留原始请求体和 `X-Relay-Signature`。关闭请求体和密钥日志，限制请求大小为 16 KiB，配置限流并保持两端时钟同步。禁止出站代理和内网路由。转发服务能看到回调地址和两个编号，请使用自己管理的主机。
3. 设置 Worker 变量 `mcp_events_relay` 为该 HTTPS 地址，例如 `https://relay.example.org/deliver`。服务校验请求签名和时间，每次建立连接都检查所有解析地址，直连已验证的公网 IP，并以原域名校验 TLS。两段请求都拒绝重定向。Cloudflare 的 [resolveOverride 对域名有同区限制](https://developers.cloudflare.com/workers/runtime-apis/request/)，无法对任意外部回调固定连接地址。

回调地址与签名密钥用从 Worker 的 `jwt_secret` 派生的密钥加密保存。更换登录密钥后需要重新订阅。每次授权最长 7 天，不超过连接有效期。客户端在 `refreshBefore` 前续期。验证结果按连接和回调地址缓存 10 分钟，换签名密钥后保留 5 分钟双签名。

## 验收

用两个测试邮箱和两个连接检查。只订阅其中一个邮箱，分别经站内直投和外部收信触发，确认两个连接各收到一次提醒，另一个邮箱没有提醒。停止一端后确认另一端继续收到。断开连接后检查操作记录。回调返回 2xx 仅表示收到请求，仍需在 ChatGPT 确认任务实际运行。

遇到超时、408、429 或服务端临时错误，约 5、20、80 秒后分别重试，事件编号保持不变。410 取消订阅，413 不重发。每封邮件单独通知。事件不重放，漏收时可用 `mail_changes` 补取，不影响原有订阅进度。

本地在 `mail-worker` 下用 Node.js 24 串行执行，参数分别指向 Wrangler 试打包文件和安装了 MCP SDK 1.32.2 的依赖目录。

```sh
node --test --test-concurrency=1 test/*.test.mjs
node test/agent-sdk-smoke.mjs <bundle/index.js> <node_modules>
node test/local-d1-smoke.mjs <bundle/index.js>
```

隔离测试使用内存数据库、Miniflare 和模拟回调，检查挑战、签名、筛选、续期、过期、取消、撤权、去重、重试、站内外收信、网页和两代资源订阅、两份旧库重复升级。没有访问真实 ChatGPT 订阅或公网回调。
