# 在 ChatGPT 接收新邮件通知

在 ChatGPT 的插件页重新扫描 Cloud Mail 的 `/mcp`，确认事件列表里出现 `mail.received`。原有 Token 和 OAuth 连接都能用。打开可使用该插件的云端对话。桌面端需要开启 Work Cloud。具体支持范围见 [OpenAI 的 MCP Events 说明](https://developers.openai.com/plugins/build/mcp-events)。

> 请用 mailboxes 列出我授权的邮箱。只订阅工作邮箱的新邮件，有新邮件时提醒我，未经我同意不要回复。

每次订阅选一个 `accountId`。通知只含邮箱编号和邮件编号。ChatGPT 如需查看邮件，可以按授权范围另行读取。请勿在对话里粘贴密钥或回调地址。要取消时说「停止提醒我工作邮箱的新邮件」。也可以在 Cloud Mail 的「AI 智能体」中移除邮箱或断开连接。

## 站长配置

Cloud Mail 在已部署的 Cloudflare Worker 中直接发送通知。沿用 D1、KV、MailHub、定时清理和自动部署命令。首次请求自动升级 D1。无需另建服务或生成转发密钥。

在 **已部署 Worker** 的「设置 → 变量和机密」中添加一项 **JSON** 变量 `mcp_events`。将下面的示例主机替换为已向接收方核实的 ChatGPT 回调主机名。

```json
{"network":"cloudflare","hosts":["callback.example.invalid"]}
```

- 只填写完整主机名，省略协议、端口、路径和密钥。系统不接受通配符。上面的域名仅作占位。OpenAI 的协议示例未指定固定回调主机。无法确认主机归属时，请保持关闭。
- 未配置时订阅返回 `unavailable`。地址不在列表时返回 `invalid_url`。移除主机后，新订阅、续期、投递和重试都会被拦截，仍可取消已有订阅。网页通知、资源订阅和补取独立运行。
- `network` 是站长对部署环境的明确声明。**不要把此变量复制到本地调试、独立 workerd 或其他网络环境。** 本地默认关闭。测试只在拦截全部出站请求的环境模拟该配置。
- 挑战、通知和重试都只允许 HTTPS 443。Worker 使用原域名建立 TLS 连接，拒绝重定向。目标 IP 由已部署 Worker 的[出站代理](https://developers.cloudflare.com/workers/reference/security-model/)在连接时检查。[Cloudflare 的出站 IP 保护](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections)不依赖 `global_fetch_strictly_public`，无需修改该标志。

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

隔离测试使用内存数据库、Miniflare 和模拟回调，检查主机限制、拒绝跳转、挑战、签名、筛选、续期、过期、取消、撤权、去重、重试、站内外收信、网页和两代资源订阅、两份旧库重复升级。本地无法验证 Cloudflare 线上出站 IP 拦截、公网 TLS 和 ChatGPT 实际接收。
