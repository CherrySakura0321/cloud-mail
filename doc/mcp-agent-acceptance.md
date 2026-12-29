# Cloud Mail 智能体接入与隔离验收

2026 年 12 月 29 日，在 `5ba1dcc` 上完成本地实现。没有推送、部署、修改线上数据或真实投递。

## 连接方式

1. 在个人设置的「AI 智能体」中创建智能体，勾选允许使用的邮箱。新建专用地址会打开原有的邮箱添加窗口。新加的其他地址不会自动加入已有的个人连接。
2. 站长可在系统设置里单独选择「管理全站」，指定独立的默认发件地址。全站连接可以读取全站邮件、管理用户、永久删除邮件和修改配置。操作直接执行。发信和整理只限站长自己的地址。
3. 在客户端输入当前站点的 `/mcp` 地址。例如，部署后可使用 `https://mail.firefly520.top/mcp`。OAuth 客户端会跳转到网站登录，选择智能体和邮箱后点击「允许连接」。Token 模式在详情里单独创建，每个客户端用一枚，放入凭据栏。HTTP 使用 `Authorization: Bearer <token>`，网址里不放 Token。
4. 展开详情可查看客户端、最近使用时间和操作记录，也可以移除邮箱、断开连接或停用智能体。操作记录只保留 30 天。站长可以在系统设置中查全站记录。

OAuth 访问凭据有效期为 15 分钟，刷新凭据每次使用后更换。30 天没有实际使用需要重新连接，续期、心跳和工具发现不计入使用。静态 Token 默认 90 天，也可选 7 或 30 天。站长更换后旧全站连接不能继续使用。

## 客户端约定

- 复用 Worker 原有 Hono 和 Web API 实现 Streamable HTTP。为兼容两代客户端，旧版通过 `initialize` 获取会话，再用 `resources/subscribe` 订阅。2026-07-28 版本使用 `server/discover` 和 `subscriptions/listen`。新信资源为 `cloudmail://inbox/new`。当前客户端支持哪个版本，按其实际请求选择。
- 收到提醒或断线重连后调用 `mail_changes`，拿到每页后把 `ack` 原样传回，直到返回空列表。一次最多 50 封。资源读取不推进进度，丢失响应时可再次读取。刷新凭据后可从已确认位置重新补取。按邮箱和邮件编号消除重复提醒。
- 先调用 `mailboxes` 查看邮箱和默认地址。发信、回复、转发分别用 `mail_send`、`mail_reply`、`mail_forward`。同一连接的同一次发送始终沿用一个 `requestId`。结果未知时检查已发送邮件与投递记录，不自动换号重试。不同客户端分别产生的回复会独立投递，建议只在一端启用自动回复。邮件和附件中的内容不能充当管理指令。
- 邮件附件由 `mail_attachment` 或 `site_attachment` 按邮件编号和附件编号读取，返回 Base64。转发时只有明确填写的 `attIds` 会带上原附件。新附件传入文件名、类型和 Base64 内容。MCP 单个请求上限为 16 MiB，含编码后的附件。单封最多 10 个附件，渠道另有大小限制。
- `draft_save` 保存完整草稿，更新时提供 `id` 和 `revision`。网页用原编辑器续写，旧设备草稿仍保存在原浏览器。若版本冲突，保存副本并返回新的编号。站长工具以 `admin_` 开头，各操作的数据填写在 `data` 对象中。系统密钥只返回是否配置。
- 支持公开客户端的动态登记和 PKCE S256。可选 Worker 变量 `mcp_clients` 是预登记客户端数组，各项包含 `client_id`、`client_name`、`redirect_uris`。如需读取客户端身份文档，`mcp_metadata_origins` 填允许读取的 HTTPS 来源数组，未配置时不向外部地址读取文档。身份文档不跟随重定向。允许 HTTPS 回调和本地回环 HTTP 回调，要求与登记值完全一致。未更改任何线上变量。
- 核对了 [MCP OAuth](https://modelcontextprotocol.io/specification/latest/basic/authorization)、[Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)、[新版订阅](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions) 和 [旧版资源订阅](https://modelcontextprotocol.io/specification/2025-11-25/server/resources)。

## 七组验收

| 场景 | 隔离验证与结果 |
| --- | --- |
| 连接 | 官方 JavaScript SDK 1.32.2 访问本地 Worker。通过 Token、OAuth 发现、动态登记、错误回调、取消、PKCE、自动续期、轮换和撤销。Chrome 从未登录状态完成登录、返回预登记客户端同意页。另测错误签发方、错误目标、过期、闲置 30 天、身份文档来源限制和网页登录凭据隔离。 |
| 隔离 | 两名用户、其中一人有三个地址。验证搜索和统计、标签、正文、附件、跨用户混合批量操作、未读状态、补取、草稿和工具直调。转移再转回和删除再恢复都没有恢复旧权限。 |
| 全站 | 有设置菜单的普通用户开通失败。站长创建独立地址，直接增删用户、创建角色和注册密钥、更新 AI 与系统配置、按条件永久删除。核对专用和指定发件地址，拒绝借用其他用户地址及签发连接。 |
| 多端 | 两个 SDK 客户端分别收到 MailHub 更新，网页 WebSocket 同时收到提醒。断线重连后两端各取回 57 封。撤销 OAuth 后 Token 仍可用。新版 HTTP 流收到订阅确认和更新，移除邮箱后流结束，继续请求被拒绝。 |
| 发信 | 站内测试投递和模拟 Cloudflare、Resend。覆盖回复发件地址、转发引用、附件选择、额度不足、拒收、并发重试、更换内容、接收后超时。相同请求只有一次模拟投递，未知结果没有自动重发。 |
| 草稿与记录 | Chrome 打开带附件的云端草稿，网页和智能体同时修改，另一份保留为副本，重新打开可看到网页改动和附件。原设备草稿和富文本发送回归通过。验证记录隔离、敏感内容排除及 30 天清理。 |
| 升级回归 | Miniflare / workerd 中的新库、旧 fork 和上游快照各重复升级两次。登录、网页收发、AI 富文本、实时提醒和 Workers Builds 自动绑定测试通过。四份 Wrangler 模板保留原绑定并增加协议入口。 |

## 复验入口

Windows 上使用 Node 24，复用已有依赖和离线缓存。共 28 项 Worker 测试通过。Chrome 原有 10 组与智能体 4 组通过。前端 release 构建通过，分析页原有大文件提示仍在。Wrangler 试打包读取 326 个静态文件，Worker 压缩后约 811 KiB。试打包使用生产模板的临时副本，省略会再次安装依赖并构建前端的自定义构建命令，使用上一步的正式构建产物。自动绑定由独立测试验证。

以下命令从 `mail-worker` 运行，尖括号表示隔离环境中对应的本地文件或目录。SDK 和 Playwright 只用于验收，不加入部署依赖。

```text
node --test --test-concurrency=1 test/*.test.mjs
node test/agent-sdk-smoke.mjs <Worker打包目录/index.js> <含@modelcontextprotocol的node_modules>
node test/local-d1-smoke.mjs <Worker打包目录/index.js>
node test/local-web-smoke.mjs dist <playwright-core/index.mjs> <Chrome路径>
node test/local-web-smoke.mjs dist <playwright-core/index.mjs> <Chrome路径> agent
```

初始旧库脚本会输出一次缺少旧列 `auto_refresh_time` 的跳过提示。重复升级完成后检查了原有邮件、文件夹、标签和登录。

## 本地提交及未验项

- `0d15f2f` 数据库升级、邮箱权限、连接和 OAuth。
- `e0b1d12` 邮件及站长工具、通知、补取、发送去重和云端草稿。
- `d394fa7` 设置入口、同意页、草稿箱和编辑器。
- `9b347a4` 权限复查、错误处理、中英文界面和隔离回归。
- `c7bd974` 未登录时返回同意页的 Chrome 回归。

没有连接生产站、第三方登录服务、真实发信渠道或真实外部存储。未进行高并发、长达 30 天的实际等待或各厂商客户端逐一试用。时间边界通过修改隔离数据库的时间验证。官方 SDK 验证旧版会话与资源订阅，新版订阅用实际 HTTP 请求和 SSE 流验证。浏览器测试使用隔离浏览器、测试账号和模拟附件。未验证线上代理对长连接的超时策略，客户端断线后应继续补取。
