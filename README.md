# 67 chat

一个中文在线聊天室：**不管输入什么，所有发言都统一显示为「67」，聊天原文不上传。**

项目使用 React 19、TypeScript 与 Vite 构建静态页面，可以由 GitHub Pages 托管；真实跨用户聊天由 Supabase 数据库与 Realtime 提供，在线人数与在线成员由 Supabase Presence 同步。访客只需填写昵称，无需注册账号。

> **已上线：[打开 67 聊天室](https://k1mjisoo.github.io/67-chat/)**。源码在公开仓库 [K1Mjisoo/67-chat](https://github.com/K1Mjisoo/67-chat/)，真实跨用户消息由 Supabase 同步。两个独立浏览器身份的公网收发、历史与在线人数验收已通过，详见 [LIVE-VERIFICATION.md](docs/LIVE-VERIFICATION.md)。

## 功能

- 中文聊天界面，发言内容始终为「67」。
- 内置 `lobby`、`night`、`ideas` 三个房间，无需提前在数据库中创建；也可以创建公开自定义房间。
- 最近 80 条历史消息，按时间顺序显示；新消息通过数据库 INSERT 事件实时到达其他客户端。
- 匿名身份无需登录，Supabase Presence 同步当前房间的在线人数与昵称。
- 实时消息、在线状态分别报告连接情况，并提供中文错误提示。
- 未配置 Supabase 时明确进入**本地预览**，不会假装已经连接其他用户。
- 响应式浅色界面、移动端导航、键盘发送、昵称与表情选择、带正确房间参数的邀请链接。
- 断线恢复后补拉历史；在线人数仅在真正收到 Presence 同步后显示，不以本机或示例人数代替。
- 数据库约束固定消息内容、检查输入并做基础限流；公开角色没有编辑或删除权限。

## 原文为什么不会上传

原文的转换发生在浏览器。云端发送接口**拒绝非 `67` 的聊天内容**，并且只构造以下字段：

```text
id, room_slug, nickname, body: '67', client_id, created_at
```

不会展开发送整个输入对象，也没有原文、原始内容或任意附加字段的上传路径。数据库 `messages.body` 与 INSERT 触发器再次强制 `body = '67'`；读取历史和实时事件时也始终把消息展示内容固定为 `67`。

这是“**聊天原文不进入网络请求**”，而不是先把原文上传再让服务器删除。昵称、房间名称与简介仍会共享，请不要在这些字段中写敏感信息。详见下方的隐私边界。

本应用不主动持久化聊天原文，输入框关闭或发送后即清空原文。浏览器、输入法、剪贴板和系统备份不受本应用控制，请勿输入个人信息。「匿名发送」仅替换显示昵称，消息和在线状态仍公开包含可关联的匿名设备 UUID，不等于完全匿名。

## 本地运行

需要 Node.js 22 与 pnpm。安装项目的依赖并启动 Vite：

```sh
pnpm install
pnpm run dev
```

构建与本地查看生产构建：

```sh
pnpm run build
pnpm run preview
```

Vite 使用相对资源路径 `base: './'`，适用于 GitHub Pages 的仓库子路径。项目清单与 `build` 脚本应随源码一起提交；第一次安装没有锁文件也能使用 `pnpm install`，有经过检查的锁文件后可在 CI 中改用 `pnpm install --frozen-lockfile`。

本项目固定 pnpm 10.12.1（[版本元数据](https://registry.npmjs.org/pnpm/10.12.1)），Supabase JS 最低 2.121.0（[版本元数据](https://registry.npmjs.org/@supabase/supabase-js/latest)），需要 Node.js 22。测试命令与验收范围见 [TESTING.md](docs/TESTING.md)。

本地预览只保留最近 100 条 `67`，不会无界增长。支持 Web Locks 的浏览器串行写入并同步修剪历史；不支持时采用最多 200 个近期不可变记录的回退方式，旧浏览器的高并发保存能力有限制。真实共享消息使用云端数据库，不依赖本机预览记录。

## 当前上线状态

- GitHub Pages 正式地址：<https://k1mjisoo.github.io/67-chat/>。
- Supabase 数据库、RLS、基础限流、Realtime publication 已实际安装并验证。
- 两个独立浏览器身份在公开 HTTPS 地址双向收发 `67` 成功，原文未进入上传请求。
- 历史刷新、真实在线人数 2 → 1，以及手机尺寸公网访问已通过。
- 118 个单元测试通过，25 个浏览器交互测试通过（3 项按设备范围跳过）。
- 实体手机、独立物理网络与完整防刷不在本次已验证范围内。专用验收房间「联机验收」保留了固定 `67` 测试消息。
- GitHub Pages 在部分国内网络可能不稳定，访问者需使用可正常连接 GitHub Pages 的网络。

## 连接 Supabase

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 创建自己的项目。
2. 在同一个项目的 SQL Editor 中，完整执行 [schema.sql](supabase/schema.sql)。脚本创建公开表、匿名 RLS 策略、校验与限流触发器，并将两张表加入 Realtime publication。
3. 在项目根目录建立 `.env.local`，填写下面两项。它们是构建时的公开配置，必须来自你的项目：

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_替换为你自己的公开key
```

也兼容旧版 `anon` JWT（其 JWT `role` 必须是 `anon`）。推荐新版 `sb_publishable_...` 公开 key。不要把项目地址写成 `/rest/v1`，不要加入引号、多余空格或账号密码。

4. 修改环境变量后重启 Vite。不要只配置其中一个；两个都未配置时才进入本地预览。

配置无效时不会偷偷伪装成正常的共享聊天：消息发送被禁用，新建房间也明确仅保存到本机。

**无需注册游客，也无需打开“匿名 Auth 登录”开关。** 本项目直接使用 Supabase 的公开 `anon` 角色与 RLS；这不是调用 `signInAnonymously()`。支持 Supabase JS v2 的 legacy anon JWT 与新 publishable key，现代 API key 的使用规则见 [Supabase 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)。

### 密钥边界

- 浏览器**禁止**使用 `service_role` JWT、`sb_secret_...` 密钥或数据库密码。配置解析会拒绝 `service_role` JWT 与 `sb_secret_` 密钥。
- 公开 anon / publishable key 本来就会出现在浏览器构建产物中，它不是秘密；真正的访问边界由 RLS 和数据库校验保证。
- 不需要、也不要在本应用或 GitHub Variables 中填写 Supabase 服务密钥。
- `.env.local` 只用于本地构建，应保持在 `.gitignore` 中，不提交仓库。

## GitHub 公开发布

1. 创建 GitHub 仓库并提交完整项目到 `main`。
2. 在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
3. 在 **Settings → Secrets and variables → Actions → Variables** 新建仓库级 Variables：

   | 名称 | 值 |
   | --- | --- |
   | `VITE_SUPABASE_URL` | 你的 Supabase 项目根地址 |
   | `VITE_SUPABASE_ANON_KEY` | 你的公开 publishable key，或 legacy anon JWT |

4. 推送到 `main`，或在 Actions 中手动运行 **Deploy 67 chat to GitHub Pages**。工作流安装 Node.js 22 与 pnpm、构建 `dist`，再部署到 Pages。
5. 部署成功后，在 Pages 设置或部署 job 的 `page_url` 查看实际网址。默认格式为：

```text
https://<GitHub用户名或组织名>.github.io/<仓库名>/
```

如果配置了 Pages 自定义域名，以设置中显示的网址为准。**上面是网址格式，不是已经存在的上线承诺。**

完整步骤、匿名 SQL 检查、跨浏览器验证和故障处理，请看 [中文发布指南](docs/DEPLOY.md)。GitHub 的官方步骤见 [使用自定义工作流发布 Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

## 本地预览与真实上线不是一回事

两项 Variables 都未配置时，工作流仍能构建并部署**明确标注的本地预览**，并在 Actions 日志中给出中文警告。此时不同用户不会通过这个页面共享消息。

配置错误、RLS 或 Realtime 尚未就绪时，也不能称为“真实跨用户聊天已上线”。必须实际打开同一公开网址，用两个独立浏览器身份验证收发、历史与在线人数。

GitHub 保存的是代码与静态构建产物；聊天消息和房间信息保存在你的 Supabase 项目中。Presence 是实时连接状态，不是写入 GitHub 的在线日志。

## 安全与隐私限制

- **公开即公开。** 匿名游客可以读取公开消息历史并提交固定内容 `67`；任何人都可以伪造昵称与 `client_id`，在线人数不是实名人数证明。
- 消息公开角色只有 SELECT / INSERT，没有 UPDATE / DELETE；管理员仍可在 Supabase 后台维护数据。客户端没有历史撤回功能。
- 同一 `client_id` 每分钟最多 12 条消息，使用数据库触发器与事务级 advisory lock 防并发绕过。新建自定义房间按 `created_by` 每 10 分钟最多 3 个，全站每分钟最多 20 个。
- 消息与建房请求携带浏览器生成的 ISO 时间。数据库收到请求时，若该时间与服务器相差超过 **2 分钟**（网络延迟与设备时钟偏差都会计入），就拒绝操作；正常请求保存为服务器 `now()`，不会使用伪造时间绕过限流。
- `client_id` 可以被替换，昵称可以被冒用；这些基础限流**不是完整防刷、实名认证或防滥用方案**。长期公开使用还需要结合自己的配额、风控、数据保留与内容管理措施。
- 这不是端到端加密。Supabase、托管平台及基础设施仍可能产生访问日志；昵称、匿名 UUID、房间信息与时间戳会共享。
- 原文不上传保证的是聊天内容的实现边界，不是“整个应用完全匿名”。房间名、简介、昵称都可能承载用户输入，请不要把原文或秘密放入这些字段。
- 历史消息会保存在 Supabase，受项目配额、可用性及数据保留策略影响；在线成员在连接或离开时由 Presence 更新。

## 源码位置

| 位置 | 职责 |
| --- | --- |
| [cloud.ts](src/lib/cloud.ts) | 配置校验、固定 67 消息传输、房间与 Presence 订阅 |
| [schema.sql](supabase/schema.sql) | 可重复执行的公开表、RLS、输入校验、服务器时间与基础限流 |
| [deploy.yml](.github/workflows/deploy.yml) | GitHub Actions 构建与 Pages 部署 |
| [DEPLOY.md](docs/DEPLOY.md) | 从创建仓库到手机访问与故障排查的完整中文指南 |
| [DESIGN.md](docs/DESIGN.md) | 视觉方向、交互与隐私设计 |
| [TESTING.md](docs/TESTING.md) | 单元、浏览器与真实跨用户验收步骤 |
