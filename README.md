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

