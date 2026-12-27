# Cloud Mail Fork 重构交付

## 起点与对照

- 工作区为 `C:/Users/Firefly/orca/workspaces/cloud-mail/refactor-fork-features`，交付分支为 `CherrySakura0321/refactor-fork-features`。
- `history/clean-fork-main-20261227` 的 `04e6e1c` 与本地远端追踪引用 `origin/main` 的 `14720a6` 指向同一棵树 `c52b50148f2612c8653e0c5f9b62740275389e94`。以原始上游 `152b890` 对比该树，实际差异为 68 个文件。按清理分支历史逐项追溯功能来源和合并适配。
- `e97c3c1` 和 `3ebb63c` 分别整合上游搜索、附件处理、登录校验、WebSocket、图片代理等。`ebc6fb2` 和 `670a5bd` 摘自上游 `5ea856b` 和 `c31d882`。`1670e88` 汇合了这两次索引改动及 `55110ee`、`5fe5274`。`68e5105` 选择性复用了上游 `e030922` 的列表摘要处理。
- 对照了上游 `c2115a4` 的文件夹、角色授权、搜索和初始化实现。复用了文件夹归属谓词、同批解除归属与删除、搜索条件复用及角色删除事务。角色删除停用旧邀请码并保留登记行，以便查看历史。文件夹保留叉版的图标、数值 ID、标签并行和旧库空归属。上游新增的回收站、文件夹额度、按名称路由未纳入本次范围。 [上游 c2115a4](https://github.com/maillab/cloud-mail/commit/c2115a4)

## 覆盖清单

以下服务、实体和页面路径分别位于 `mail-worker/src` 与 `mail-vue/src`。提交按功能分组，部分通用修复跨越了原有边界。

| 功能 | 差异来源和原有入口 | 处理和核验 |
| --- | --- | --- |
| 首次初始化、旧库升级和索引 | 合并适配及上游摘取。`init/init.js`、`entity/email.js`、`entity/folder.js`、`entity/tag.js`、`entity/email-tag.js`、`entity/setting.js`、`lib/email-list-columns.js` | 逐表识别已有列，保留历史设置、图标、邮件及角色授权。只合并重复关系行，索引和清理触发器支持重复初始化。新增日配额日期、会话版本及发送统计字段。真实本地 D1 验证首次初始化和部分旧列数据库重复升级。 |
| 登录、注册、邮箱恢复 | 自研 `c64a22b` 加上上游登录适配。`account-service`、`login-service`、`user-service`、`views/reg-key` | 主邮箱与用户同批写入。自助恢复验证原密码并保留用户 ID；仅邮箱原归属可恢复已软删除的别名。旧会话失效，管理员删除角色时邀请码记录仍可追溯。覆盖大小写、失败回滚、跨用户和旧会话。 |
| 权限和租户隔离 | 自研 AI 权限和路由扩展。`security/security.js`、`service/perm-service.js`、`hono/webs.js`、`mail-vue/src/perm/perm.js` | HTTP 和 WebSocket 握手复用会话校验。AI 聊天、分类、打标各自匹配角色权限。权限种子由初始化写入。身份设置、用户归属与授予关系通过批次维护。覆盖未授权路由、角色替换和报表范围隔离。 |
| 文件夹、标签管理 | 自研 `44c082b`、`f3432c0`、`5b4cdb9`。`folder-api`、`tag-api`、`folder-service`、`tag-service`、`request/folder.js`、`request/tag.js`、`store/folder.js`、`store/tag.js`、`layout/aside`、`views/folder`、`views/tag` | 共用按用户管理、同名检查和排序逻辑。导航可到达管理页。历史图标显示及空归属兼容，移出文件夹后保留邮件。跨用户的列表、移动和删除已验证。 |
| 批量、右键和详情 | 自研 `84c1e2b`、`24f2ccf`、`f63804b`、`e6f9d96`。`email-api`、`email-tag-service`、`request/email.js`、`components/email-scroll`、`views/content` | 单封和批量共用选择对话框及带归属校验的标签写入。混入其他用户邮件时整批保持原状。软删除保留标签以便恢复，物理删除清理关联。浏览器覆盖右键、批量、详情刷新和标签变更。 |
| 列表、摘要、搜索和回复 | 上游搜索、索引和摘要摘取，合并后增加文件夹和标签查阅。`email-service`、`utils/email-utils.js`、`views/email`、`views/all-email`、`views/send`、`views/draft`、`60b29d6` | 分页默认走摘要，正文和附件按邮件 ID 取回。复用搜索条件，校验账户和邮件归属，用请求版本处理切换后的旧响应。回复、转发继续使用原始正文。图片代理实现和签名校验沿用原有模块。 |
| 发信配额和统计 | 上游发信渠道与定时任务的保留和适配。`email-service`、`user-service`、`role-service`、`const/entity-const.js`、`analysis-service` | 发信前在 D1 预占，未成功的部分退回，管理员重置后旧请求不能扣减新计数。UTC 日期切换可按请求恢复，凌晨任务补齐。每日发送量由 D1 原子累加。覆盖并发与部分成功。 |
| AI 服务、系统设置与编辑器 | 自研 `25188d0`、`b59faa2` 及后续修复。`ai-api`、`ai-service`、`email/email.js`、`setting-service`、`views/sys-setting`、`components/ai-dialog`、`components/tiny-editor`、`layout/write`、`layout/index`、`request/ai.js`、`utils/writer-utils.js` | Workers AI 与原设定的外部接口共用流式读取、错误分类和取消。自动整理按角色授权，打标合并原标签。AI 原文以文本渲染，插入编辑器时转义并保留引用。系统设置只显示密钥遮罩。浏览器验证流式结果插入 TinyMCE。 |
| 个人报表和全站分析 | 自研 `4395d32`、`443f6f2`、`e4ca448`、`46140f7`、`fafcc37`。`report-api`、`report-service`、`report-dao`、`const/kv-const.js`、`request/report.js`、`views/analysis` | 月份边界、趋势和活动时段共用所选时区，支持夏令时。报表缓存区分时区、个人与全站，个人报表仅统计自己的数据。收件人榜使用历史收件人 JSON。切换范围会取消旧请求，图表在离开界面时释放。AI 分析只使用报表计数。 |
| 导航、主题和中英文 | 自研导航、账号改名及上游合并适配。`router/index.js`、`layout/header`、`mail-vue/index.html`、两端 `i18n/zh.js` 和 `en.js` | 邮件详情支持直达和刷新，换用户清理会话相关状态。保留移动端顶栏颜色和主题切换。选择背景失败或超时只放行一次。服务端语言按请求隔离，前端补齐结果和错误文案。 |
| 配置、构建和使用文档 | 合并及仓库适配。`.github/workflows/deploy-cloudflare.yml`、`.gitignore`、`CLAUDE.md`、`doc/github-action.md`、根 `package.json` 和 `pnpm-lock.yaml` | 保留现有部署入口与绑定名。添加共享流解析文件的构建路径，保留测试环境部署命令名 `deploy:test`。常规 `pnpm test` 运行离线回归，移除原来无法运行的 Vitest 示例和依赖。Vite 模式沿用既有输出路径。 |

## 本地提交

| 提交 | 内容 |
| --- | --- |
| `f838ff2` | 数据库迁移、邮件整理和权限基础 |
| `2bc7547` | 账号归属、会话、发信计数与配额 |
| `462ea67` | 报表、全站分析与 AI 服务 |
| `7b1c7ee` | 列表和详情、文件夹及标签交互、编辑器和浏览器验收 |
| `5e9c12b` | 配额重置并发、角色关系、AI 截断、D1 验收和构建依赖清理 |

## 证据与待验范围

- Windows Node 24 下运行 `pnpm test`。9 项回归通过，覆盖旧库重复升级、跨用户、批量、注册回滚、角色和邀请码、发信并发与部分成功、时区和 AI 断流。
- 离线 Vite release 构建完成。Wrangler 采用本机缓存做打包试运行，命令在 `--dry-run` 退出。Miniflare 用同一 Worker 包在两份隔离 D1 上验证建库与重复升级。
- 使用已安装的 Chrome 和 Playwright，在隔离浏览器上下文及临时本地接口验证文件夹列表、刷新详情、右键标签、批量移除标签、分析图表及 AI 内容安全插入 TinyMCE。
- 169 个 JavaScript 模块通过语法解析。共享 SSE 解析器和邮件 HTML 工具通过 `tsc --allowJs --checkJs`。项目级入口通过 Vite 与 Wrangler 构建。构建仍提示有分块在最小化后超过 500 kB，缓存的 Browserslist 数据也有更新提示。
- 待验范围包括生产规模旧库的索引耗时、Cloudflare KV 跨地域传播、已建立的 WebSocket 在角色变更后的行为，以及真实 CF Email、Resend、Workers AI、OAuth 和外部 AI 服务。邮件提供商通讯中断而未回传接收结果时，实际投递状态无法由本地测试确认。

## 验证入口

- 普通回归用 `pnpm test`。所用 SQLite 数据库为内存夹具。
- `mail-worker/test/local-web-smoke.mjs` 接受 Vite 产物目录、现有 Playwright 入口文件和 Chrome 可执行文件三个参数。脚本结束时关闭临时浏览器和本地接口。
- `mail-worker/test/local-d1-smoke.mjs` 接受 Wrangler 试运行生成的 Worker 脚本路径。脚本使用 Wrangler 自带的 Miniflare，结束时释放本地运行时。
- D1 多语句写入使用同批事务，ID 集合使用单一 JSON 参数以避免触及绑定上限。 [D1 批次](https://developers.cloudflare.com/d1/worker-api/d1-database/) [D1 限制](https://developers.cloudflare.com/d1/platform/limits/)
