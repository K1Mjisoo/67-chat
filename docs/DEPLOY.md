# 「67 chat」中文发布指南

本指南从已有项目源码出发，完成 **GitHub 仓库 → Supabase 数据库 → GitHub Pages → 两浏览器真实聊天验证**。项目本身不会替你创建仓库或自动上线；只有以下配置完成、Actions 成功且跨用户验证通过，才算真实公开聊天室上线。

## 0. 先分清三种状态

| 状态 | 表示什么 | 不代表什么 |
| --- | --- | --- |
| 本地预览 | 未配置两个 Supabase Variables，页面明确标注预览 | 不是跨用户在线聊天 |
| Pages 部署成功 | 静态网页已经发布，Pages 显示实际网址 | 不自动证明数据库、RLS、Realtime 可用 |
| 两个独立客户端验证通过 | 同一公开网址能真实收发「67」、读取历史并同步在线成员 | 不等于有完整防刷、实名认证或端到端加密 |

需要 GitHub 与 Supabase 账号、一个可创建的 Supabase 项目，以及现代浏览器。建议使用 Node.js 22 与 pnpm 做本地检查；真正发布时依赖由 GitHub Actions 安装。

## 1. 创建仓库并推送源码

1. 登录 GitHub，点击 **New repository**。例如取名为 `67-chat`。
2. 若要按公开项目的常规流程使用 GitHub Pages，创建公开仓库。主分支使用 `main`。
3. 把完整项目源码保存到本地项目目录，包括 React / TypeScript / Vite 文件、`package.json`、`supabase/schema.sql`、`.github/workflows/deploy.yml`、本说明和 README。
4. 确保 `.gitignore` 忽略 `.env.local` 及其他包含真实配置的本地环境文件。**不要把数据库密码、`service_role` JWT 或 `sb_secret_` 密钥提交到仓库。**

若这个目录还没有 Git 提交或远端，可在项目目录中使用下面的命令。尖括号部分必须替换成你的真实信息；已有仓库时沿用自己的提交与 push 流程，不要覆盖已有远端历史。

```sh
git init -b main
git add .
git commit -m "feat: 67 chat"
git branch -M main
git remote add origin https://github.com/<用户名>/<仓库名>.git
git push -u origin main
```

也可使用 GitHub Desktop 或网页上传源码。工作流文件必须保留 `.github/workflows/deploy.yml` 这个路径；默认分支必须为 `main`。

## 2. 创建 Supabase 项目并取得公开配置

1. 打开 [Supabase Dashboard](https://supabase.com/dashboard)，新建项目，选择你需要的组织、名称与区域，等待项目准备完成。
2. 保存好你在创建项目时设置的数据库密码，但**不要把密码填进本网页项目、GitHub Variables 或浏览器代码**。
3. 在项目页面找到 Project URL，通常形如：

   ```text
   https://YOUR_PROJECT_REF.supabase.co
   ```

   这里只复制项目根地址，不添加 `/rest/v1`。
4. 在项目 API Keys 或 Connect 面板取得公开 key。推荐 `sb_publishable_...`；也支持旧版 `anon public` JWT，其 payload 中的 `role` 必须是 `anon`。
5. 不要复制 `service_role` JWT、`sb_secret_...` 或其他高权限秘密。浏览器不需要服务密钥。

现代与旧版 API key 的区别可参考 [Supabase 官方 API Keys 文档](https://supabase.com/docs/guides/getting-started/api-keys)。新版 publishable key 是为浏览器等公开环境准备的低权限 key，访问边界仍由 RLS 决定。

## 3. 在 SQL Editor 安装数据库与匿名访问策略

1. 打开**同一个** Supabase 项目的 **SQL Editor**，新建查询。
2. 复制 `supabase/schema.sql` 的全部内容，运行。不要只运行其中某一段。
3. 等待 Success。安装脚本包含以下工作：
   - 创建 `public.messages` 和 `public.rooms`。
   - 消息主键 UUID、固定 `body = '67'`、合法房间标识、合法昵称、服务器时间。
   - 房间主键 slug、合法名称与简介、匿名创建者 UUID、创建时间。
   - 给 `anon` 与 `authenticated` 开放 SELECT / INSERT，启用 RLS；公开角色没有 UPDATE / DELETE 权限和策略。
   - 数据库触发器做输入检查、时间检查和基础限流。
   - 两张表加入 `supabase_realtime` publication，并设置 replica identity full。

脚本使用 `CREATE TABLE IF NOT EXISTS`、条件新增约束及 publication 成员检查，**设计为可重复运行**。它只重建本项目自己命名的触发器与 RLS 策略，不删除表、不删除已有消息或房间。仍建议先在新建项目中执行，并确认页面显示 Success。

`lobby`、`night`、`ideas` 是客户端内置房间，不必预先插入 `rooms`。真实在线人数使用 Presence，不需要创建额外的在线用户数据表。

### 3.1 匿名 SQL 检查：可以读和写，但不能编辑

下面是在 SQL Editor 中由**你执行**的可选检查，不是已经替你运行过的测试。`SET LOCAL ROLE anon` 直接检查匿名数据库角色，不需要游客注册，也不需要打开匿名 Auth 登录开关。

下面的 INSERT / SELECT 在事务内执行，最后 `ROLLBACK`，**不会留下测试消息**：

```sql
begin;
set local role anon;

insert into public.messages (id, room_slug, nickname, body, client_id, created_at)
values (gen_random_uuid(), 'lobby', '匿名SQL检查', '67', gen_random_uuid(), now())
returning id, room_slug, nickname, body, client_id, created_at;

select id, nickname, body, created_at
from public.messages
where room_slug = 'lobby'
order by created_at desc
limit 5;

rollback;
```

预期 INSERT 返回一条 `body = '67'` 的消息，匿名 SELECT 能读到公开记录。`ROLLBACK` 取消本次插入，不删除任何已有数据。

如果还想确认匿名角色不能编辑，可以在另一个查询中执行：

```sql
begin;
set local role anon;
update public.messages set nickname = '不能编辑' where false;
rollback;
```

预期 UPDATE 返回权限拒绝。这正是安全边界的正常结果；如果报错中断事务，再执行一次 `rollback;` 即可。

这些 SQL 检查只能说明数据库权限与触发器能否工作，**不能代替浏览器、Realtime 与跨用户验证**。

## 4. 可选：先在本地连接并预览

项目根目录创建 `.env.local`：

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_替换为你自己的公开key
```

然后运行：

```sh
pnpm install
pnpm run dev
```

修改环境变量后重启开发服务器。两个值都不填写时是本地预览；只填写一个、填写无效 URL 或服务密钥时，配置检查会给出中文错误。

`.env.local` 不要提交 GitHub。本地匿名身份通常属于当前浏览器存储，要测试两个用户，请用两个浏览器或彼此隔离的普通/隐私会话，而不是只开两个共享同一身份的普通标签页。

## 5. 添加 GitHub Actions 的公开 Variables

进入 GitHub 仓库：

**Settings → Secrets and variables → Actions → Variables → New repository variable**

添加以下两个**仓库级 Variables**：

| 名称 | 填写内容 |
| --- | --- |
| `VITE_SUPABASE_URL` | 你的 Supabase 项目根 HTTPS 地址 |
| `VITE_SUPABASE_ANON_KEY` | 你的 `sb_publishable_...` 公开 key，或 role 为 anon 的 JWT |

不要带多余空格、引号或换行。不要填写 `service_role`、`sb_secret_`、数据库密码。公开 key 会进入浏览器构建，因此使用 Variables 是可以的；权限必须由 RLS 限制，而不是靠隐藏公开 key。

这里不需要服务密钥、数据库连接字符串或 Supabase CLI token。工作流只在构建静态页面时注入这两个公开值。

## 6. 启用 Pages 并运行工作流

1. 在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。不要选“从分支部署”，本项目已有自己的部署工作流。
2. 推送 `main` 会自动运行 **Deploy 67 chat to GitHub Pages**。
3. 也可以进入 **Actions → Deploy 67 chat to GitHub Pages → Run workflow → main → Run workflow** 手动触发。
4. 工作流按以下顺序执行：
   - `actions/checkout@v4` 取得源码。
   - `actions/setup-node@v4` 安装 Node.js 22。
   - 通过 `corepack enable pnpm` 启用 pnpm，执行 `pnpm install`。
   - `actions/configure-pages@v5` 配置 Pages。
   - `pnpm run build`，构建时的 `VITE_*` 来自仓库 Variables。
   - `actions/upload-pages-artifact@v3` 上传 `dist`。
   - `actions/deploy-pages@v4` 发布页面，输出实际 `page_url`。

工作流权限为 `contents: read`、`pages: write`、`id-token: write`。部署 job 使用 `github-pages` 环境；若组织策略要求管理员批准，请先由管理员处理。参考 [GitHub 自定义工作流官方说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

**没有配置两个 Variables 也能构建。** 此时日志会显示中文 warning，页面必须明确标注本地预览，不能把它介绍成真实共享聊天。若已配置但值错误，页面应给出中文配置或连接错误；构建成功本身不是 Supabase 连接成功的证明。

工作流使用 `pnpm install`，首次构建不依赖锁文件。以后提交经过检查的 `pnpm-lock.yaml` 后，可以改为 `pnpm install --frozen-lockfile` 固定依赖版本。

发布任务也会运行单元测试；测试或构建失败时不会继续发布。本次交付尚未实际运行这些检查，请先完成 [TESTING.md](TESTING.md) 中的本地验收。

## 7. 查看公开网址

部署 job 成功完成后：

- 在 **Settings → Pages** 查看站点网址，或
- 在部署 job 的输出中查看 `page_url`。

未配置自定义域名时，格式为：

```text
https://<GitHub用户名或组织名>.github.io/<仓库名>/
```

例如用户名 `alice`、仓库 `67-chat` 的网址格式是 `https://alice.github.io/67-chat/`。这只是示例，**不是已创建的仓库或已经上线的网址**；请实际使用你自己成功部署后的地址。

页面资源使用相对路径 `base: './'`，因此在仓库子目录下也能加载。不要把本地 `http://localhost` 地址发给手机上的其他用户。

## 8. 验证两个浏览器真实跨用户聊天

### 8.1 收发与历史

1. 浏览器 A 打开**公开 HTTPS 网址**，填写昵称，进入 `lobby`。
2. 浏览器 B 打开**同一网址**，填写不同昵称，也进入 `lobby`。推荐用另一款浏览器或独立隐私会话，使匿名身份独立。
3. 确认两个页面都不是“本地预览”，并能显示真实连接状态。
4. A 发送任意文字，B 应即时收到 `67`。A、B 的聊天展示都只能有 `67`，而不是原文。
5. B 发送一条消息，A 也应收到的只是 `67`。
6. B 刷新，应能重新读取已保存的历史消息；消息顺序按服务器时间递增，加载的是最近 80 条范围。
7. A 也刷新，应看到同样已保存的数据库历史，而不是只存在各自浏览器里的演示数据。

### 8.2 在线人数与房间隔离

1. 两个不同匿名身份都在同一房间时，Presence 应同步两个在线成员。在线连接就绪需要短暂时间。
2. B 关闭页面，A 的在线列表应移除 B；Presence 更新可能有短暂延迟。
3. 两者都切换到 `night`，历史和实时消息应与 `lobby` 分开。
4. B 创建自定义房间，例如 slug 为 `test-room`。A 的房间列表应通过 rooms INSERT 事件收到该房间。
5. 重复提交同一房间 slug，应返回已有房间，不需要给匿名角色开放 UPDATE 权限。

同一浏览器普通标签页可能共享 `client_id`；传输层按 `client_id` 去重在线成员，因此要验证“两个人”必须使用独立身份。若实时消息显示已连接但在线列表未连接，分别排查消息订阅与 Presence，它们是独立通道。

## 9. 手机访问

1. 先完成公开 Pages 部署与桌面双浏览器验证。
2. 手机通过自己的 Wi-Fi 或移动网络打开同一个公开 HTTPS 网址，而不是电脑上的 localhost。
3. 填写昵称，进入同一房间，发送一条「67」消息。
4. 桌面浏览器应收到它；手机也应收到桌面的消息。

锁屏、切后台或网络切换可能让 Presence 暂时离线；回到页面并恢复网络后重新连接。聊天历史仍在 Supabase，不以手机本地预览代替真实服务器数据。

## 10. 必须接受的安全与隐私限制

1. **公开房不是私房。** RLS 的公开 SELECT 意味着知道项目公开地址与 key 的任何人可以读取共享历史；公开 INSERT 允许匿名提交固定 `67`。没有私密房间访问控制。
2. **昵称和 client_id 可以伪造。** 无注册的公开写入不能证明对方是谁，也不能证明每个匿名 UUID 都对应一个真人。
3. **限流是基础保护，不是完整防刷。** 消息每 `client_id` 每分钟最多 12 条；新建房间每 `created_by` 每 10 分钟最多 3 个、全站每分钟最多 20 个。数据库使用 advisory lock 处理并发。攻击者仍可更换 UUID，配额与滥用防护需要额外管理。
4. **请求时间偏差超过 2 分钟会被拒绝。** 浏览器生成 ISO 时间，数据库收到消息或建房请求时与服务器 `now()` 比较；网络延迟和设备时钟偏差都会计入，总偏差大于 2 分钟就拒绝。成功请求保存服务器时间，防止利用客户端时间绕过限流。请检查设备时钟、网络后重试；本地预览不经过这个数据库检查。
5. **原文不上传，不是端到端加密。** 发送接口只发送六个白名单字段，`body` 固定 `67` 并拒绝其他正文，数据库再次检查。昵称、房间名称与简介会共享，不要在这些字段写敏感内容。
6. **GitHub 只保存代码，不保存消息。** 消息和房间存在 Supabase；Presence 不写入 GitHub 仓库。
7. **管理员仍有管理权。** 公开用户无编辑/删除权限，不代表项目管理员无法维护数据库。请自行决定数据保留、配额、备份与清理策略。
8. **无账号不等于无基础设施日志。** 托管与 Supabase 可能记录访问信息；应用只保证聊天原文不上传，不承诺整个应用完全匿名。
9. **匿名昵称不等于不可关联。** 公开消息和 Presence 包含浏览器生成的匿名 UUID，同一身份可以关联发言。匿名发送开关仅替换显示昵称。

若要长期开放给大量访客，应增加受控后端风控、验证码、审核和数据保留方案；本项目的基础 RLS 与触发器不能替代这些措施。

## 11. 常见故障

| 现象 | 检查与处理 |
| --- | --- |
| 页面一直显示本地预览 | 两个 Variables 是否都添加在 Actions 的仓库 Variables 中；改完后必须重新运行 workflow，而不是只刷新已构建的页面。 |
| 只配置一个变量或提示地址无效 | 填写 Supabase 项目根 HTTPS 地址和完整公开 key；不要带 `/rest/v1`、路径、查询参数或账号密码。 |
| 提示 service_role / sb_secret_ 被拒绝 | 改用 `sb_publishable_...` 或 legacy anon public JWT。若真实高权限密钥曾被公开提交，应立即在 Dashboard 撤销/轮换，不能靠隐藏前端解决。 |
| 401 / 403 / RLS 拒绝 | 在正确项目完整执行 `schema.sql`，确认 anon SELECT / INSERT 策略与表权限，检查公开 key 是否来自同一项目；JS 客户端使用 Supabase JS v2。 |
| 提示表或字段不存在 | 确认 SQL 运行在同一个项目的 `public` schema，查询是否成功执行，而不是误用了另一个 Supabase 项目。 |
| 发送成功，但对方未即时收到 | 双方是否同一房间；Supabase Realtime 是否可用；`messages` 与 `rooms` 是否在 `supabase_realtime` publication 中且允许 INSERT。先刷新验证数据库历史，再排查 WebSocket/网络。 |
| 实时消息正常，但在线人数不更新 | 单独检查 Presence 的连接状态、成员 UUID、昵称和 ISO 在线时间；确认是独立浏览器身份。关闭页面后的移除可能有短暂延迟。 |
| 两个标签页只显示一个在线成员 | 若共享同一 `client_id`，去重后本就只有一个身份。用不同浏览器或独立隐私会话验证两个用户。 |
| 提示“发言太快” | 同一身份在一分钟内已达到 12 条上限，稍后重试；清除浏览器身份不是风控保证，匿名 ID 可被替换。 |
| 提示设备时间无效 | 开启自动日期与时间，检查时区、设备时钟与网络；请求从生成到数据库接收的总偏差超过 2 分钟会被拒绝，正常请求保存服务器时间。 |
| 主页或静态资源 404 | 仓库名和 URL 大小写是否正确、Actions 是否成功、Pages Source 是否为 GitHub Actions、Vite 是否保持 `base: './'`。 |
| 手写房间路径后刷新 404 | GitHub Pages 是静态托管；使用界面生成的 hash/query 房间链接。若改成 History 子路径路由，需另配静态 fallback，不能只依赖相对资源路径。 |
| Actions 找不到 pnpm / Corepack | 确认 Node.js 22 的 setup 步骤、`package.json` 的 `packageManager` 设置与 GitHub runner 的网络；工作流已关闭 Corepack 的下载提示。 |
| 构建通过，但浏览器仍是旧配置 | `VITE_*` 是构建时注入，不是线上运行时设置。修改变量后重新运行 workflow，等待部署完成，再刷新页面与缓存。 |
| 手机打不开或在线状态频繁断开 | 使用公开 HTTPS 网址并切换网络测试，确认 Supabase 服务可达、浏览器足够新、没有后台限制。先用桌面双客户端排除配置错误。 |

### 11.1 可用只读 SQL 检查 publication

如果 Realtime 不工作，可在 SQL Editor 检查两表是否已加入 publication：

```sql
select pubname, schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
  and tablename in ('messages', 'rooms');
```

预期返回两行。也可在 Database / Publications 页面查看 `supabase_realtime` 是否启用 INSERT。必要时重新执行安装 SQL 的 publication 部分或整个脚本，不删除已有数据。

## 官方入口

- [Supabase Dashboard](https://supabase.com/dashboard)
- [Supabase API Keys 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)
- [GitHub Pages 自定义工作流官方说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
