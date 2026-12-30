# 上线状态与所需授权

记录日期：2026-12-30。

## 已完成的文件

- React / TypeScript 聊天室界面与响应式样式。
- 固定 `67` 的发送边界、本机预览与跨标签页同步。
- Supabase 共享消息、房间列表与真实在线状态传输源码。
- 可重复执行的数据库约束、公开访问策略和基础限流脚本。
- GitHub Pages 自动构建与部署工作流。
- 单元测试、浏览器交互测试源码与中文验收指南。

## 已实际完成的进展

1. 用户随后授权了实际执行；依赖已安装，生产构建与 114 个单元测试全部通过。
2. 浏览器完整复测为 25 项通过、3 项按设备范围跳过、0 失败。
3. 已确认 GitHub 账号 `K1Mjisoo` 登录，并创建公开仓库 [K1Mjisoo/67-chat](https://github.com/K1Mjisoo/67-chat)。
4. 本地 Git 主分支与该仓库远端已经配置。
5. 用户完成 Supabase 的 GitHub 登录授权，免费个人组织 `67 chat` 和项目 `67 chat` 已创建，区域为 `ap-northeast-2`。
6. 源码首次提交 `fae4734` 已成功推送到 `main`，GitHub Actions 中的单元测试也已通过。
7. `supabase/schema.sql` 已在实际 Supabase SQL Editor 成功执行，结果 `Success. No rows returned`。初次执行发现的 UTF-8 字节转义错误已改为 Unicode 转义并修复。
8. GitHub Pages 已保存为 GitHub Actions 发布来源。
9. Pages 工作流已成功部署，公开地址 `https://k1mjisoo.github.io/67-chat/` 通过本机代理实际返回 HTTP 200。
10. 匿名写入固定 `67` 的事务验收成功并已回滚；实时发布检查返回 `messages`、`rooms` 两行。
11. 使用正确的 publishable key 请求实际数据库 REST API，返回 HTTP 200；公开连接变量正在保存并触发重新构建。

## 当前待完成

1. 等待公开连接变量进入新构建，而不是继续展示未连接数据库的本地预览。
2. 在公开 HTTPS 地址上验证两个独立匿名浏览器身份的真实收发、历史和在线状态。
3. 实体手机与独立网络访问尚未验收。

**不能把本地源码、网址格式或预览页面介绍成已经上线。**

## 继续发布需要你提供

### GitHub

- 已确认公开仓库 `K1Mjisoo/67-chat`，并授权源码上传与 Pages 发布。
- Git 推送如需要新的登录授权，由用户通过官方登录流程完成。

不需要提供 GitHub 密码、验证码或数据库密码。请使用官方登录流程。

### Supabase

- 准备你有权使用的 Supabase 项目；如需新项目，先确认创建。
- 执行 `supabase/schema.sql`，或明确授权我代你在指定项目中执行。
- 提供项目根 HTTPS URL 与公开 `anon` / `sb_publishable_...` key，用于构建配置。
- 不提供高权限 `service_role`、`sb_secret_` 或数据库密码。

### 最终验收

- 成功运行测试与生产构建。
- GitHub Actions 的 deploy-pages 成功，得到真实公开 HTTPS 地址。
- 两个独立匿名浏览器身份在同一房间真实收发 `67`。
- 确认刷新历史、断线恢复、在线成员移除和手机公网访问。

详细操作步骤见 [DEPLOY.md](DEPLOY.md)，检查范围见 [TESTING.md](TESTING.md)。
