# 67 chat

> **做这个项目的初衷很简单：满足群友无处安放的「67」欲望。**

想说什么随便打，反正发出去永远都是一个字不多、一个字不少的 **「67」**，而且你的聊天原文**根本不会上传**。

项目使用 React 19、TypeScript 与 Vite 构建静态页面，由 GitHub Pages 托管；真正的跨群友实时聊天由 Supabase 数据库与 Realtime 提供，在线人数和成员由 Supabase Presence 同步。不用注册账号，填个昵称进来就能开始 67。

> **已上线：[打开 67 聊天室](https://k1mjisoo.github.io/67-chat/)**。源码在公开仓库 [K1Mjisoo/67-chat](https://github.com/K1Mjisoo/67-chat/)，跨用户消息由 Supabase 实时同步。两个独立浏览器身份的公网收发、历史与在线人数验收已通过，详见 [LIVE-VERIFICATION.md](docs/LIVE-VERIFICATION.md)。

## 功能

- 纯中文整活聊天界面，无论你酝酿了多少千字长文，最终发言永远只有「67」。
- 内置 `lobby`、`night`、`ideas` 三个房间，无需提前在数据库创建；也支持自己开公开自定义房间。
- 保留最近 80 条历史「67」，按时间顺序展示；新消息通过数据库 INSERT 事件实时同步给其他群友。
- 免登录匿名进入，Supabase Presence 实时同步当前房间的在线人数与昵称。
- 实时消息与在线状态分别上报连接状态，附带清晰中文提示。
- 未配置 Supabase 时自动明确进入**本地预览**模式，不会假装已经连上别人。
- 响应式浅色界面、移动端导航、键盘发送、昵称与表情选择、带房间参数的邀请链接。
- 断线重连后自动补拉历史；在线人数仅在真正收到 Presence 同步后显示，不拿本机或假数字充数。
- 数据库约束固定消息内容、校验输入并做基础限流；公开角色无编辑或删除权限。

## 原文为什么不会上传

放心大胆地打字。原文到「67」的转换发生在你的浏览器本地，云端发送接口**直接拒绝非 `67` 的聊天内容**，并且只构造以下字段：

```text
id, room_slug, nickname, body: '67', client_id, created_at
```

不会展开发送整个输入对象，也没有原文、原始内容或任意附加字段的上传路径。数据库 `messages.body` 与 INSERT 触发器会再次强制 `body = '67'`；读取历史和实时事件时同样把展示内容固定为 `67`。

也就是说，这是**“聊天原文根本不进网络请求”**，而不是传上去再删除。不过昵称、房间名称和简介仍会公开共享，请不要在这些字段里填敏感信息。

本应用不主动持久化聊天原文，关闭页面或发送后输入框即清空。浏览器、输入法、剪贴板和系统备份不受本应用控制，请勿输入个人信息。「匿名发送」仅替换显示昵称，消息和在线状态仍包含可关联的匿名设备 UUID，不等于完全匿名。

## 本地运行

需要 Node.js 22 与 pnpm。安装依赖并启动 Vite：

```sh
pnpm install
pnpm run dev
```

构建与本地预览生产版本：

```sh
pnpm run build
pnpm run preview
```

Vite 使用相对资源路径 `base: './'`，可直接适配 GitHub Pages 子路径。项目清单与 `build` 脚本应随源码一起提交；首次安装没有锁文件也能使用 `pnpm install`，有经过检查的锁文件后可在 CI 中改用 `pnpm install --frozen-lockfile`。

本项目固定 pnpm 10.12.1（[版本元数据](https://registry.npmjs.org/pnpm/10.12.1)），Supabase JS 最低 2.121.0（[版本元数据](https://registry.npmjs.org/@supabase/supabase-js/latest)），需要 Node.js 22。测试命令与验收范围见 [TESTING.md](docs/TESTING.md)。

本地预览只保留最近 100 条 `67`，不会无限膨胀。支持 Web Locks 的浏览器串行写入并同步修剪历史；不支持时采用最多 200 条近期不可变记录的回退方案，旧浏览器高并发保存能力有限。真实共享消息走云端数据库，不依赖本地预览记录。

## 当前上线状态

- GitHub Pages 正式地址：<https://k1mjisoo.github.io/67-chat/>。
- Supabase 数据库、RLS、基础限流、Realtime publication 已安装并验证。
- 两个独立浏览器身份在公开 HTTPS 地址双向收发 `67` 成功，原文未进入上传请求。
- 历史刷新、真实在线人数 2 → 1，以及手机尺寸公网访问已通过。
- 118 个单元测试通过，25 个浏览器交互测试通过（3 项按设备范围跳过）。
- 实体手机、独立物理网络与完整防刷不在本次验收范围内；专用验收房间「联机验收」保留了固定 `67` 测试消息。
- GitHub Pages 在部分国内网络可能不稳定，访问时请确保网络可正常连接 GitHub Pages。

## 连接 Supabase

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 创建自己的项目。
2. 在该项目的 SQL Editor 中完整执行 [schema.sql](supabase/schema.sql)。脚本会创建公开表、匿名 RLS 策略、校验与限流触发器，并将两张表加入 Realtime publication。
3. 在项目根目录新建 `.env.local`，填入你项目的两项公开构建配置：

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_替换为你自己的公开key
```

也兼容旧版 `anon` JWT（JWT `role` 必须是 `anon`），推荐新版 `sb_publishable_...` 公开 key。地址不要写成 `/rest/v1`，不要加引号、多余空格或账号密码。

4. 修改环境变量后重启 Vite。不要只填其中一项；两项都未配置时才会进入本地预览模式。

配置无效时不会伪装成正常的共享聊天：发送会被禁用，新建房间也会明确提示仅保存在本机。

**无需注册游客，也无需打开“匿名 Auth 登录”开关。** 本项目直接使用 Supabase 的公开 `anon` 角色与 RLS，没有调用 `signInAnonymously()`。支持 Supabase JS v2 的 legacy anon JWT 与新 publishable key，规则见 [Supabase 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)。

---

进来别客气，先发个 **67** 压压惊。
