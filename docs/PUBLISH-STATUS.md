# 上线状态与验收记录

记录日期：2026-12-30。

## 已完成的文件

- React / TypeScript 聊天室界面与响应式样式。
- 固定 `67` 的发送边界、本机预览与跨标签页同步。
- Supabase 共享消息、房间列表与真实在线状态传输源码。
- 可重复执行的数据库约束、公开访问策略和基础限流脚本。
- GitHub Pages 自动构建与部署工作流。
- 单元测试、浏览器交互测试源码与中文验收指南。

## 已实际完成的进展

1. 用户授权实际执行；依赖已安装，生产构建与 118 个单元测试全部通过。
2. 浏览器完整复测为 25 项通过、3 项按设备范围跳过、0 失败。
3. 已确认 GitHub 账号 `K1Mjisoo` 登录，并创建公开仓库 [K1Mjisoo/67-chat](https://github.com/K1Mjisoo/67-chat)。
4. 本地 Git 主分支与该仓库远端已经配置。
5. 用户完成 Supabase 的 GitHub 登录授权，免费个人组织 `67 chat` 和项目 `67 chat` 已创建，区域为 `ap-northeast-2`。
6. 源码首次提交 `fae4734` 已成功推送到 `main`，GitHub Actions 中的单元测试也已通过。
7. `supabase/schema.sql` 已在实际 Supabase SQL Editor 成功执行，结果 `Success. No rows returned`。初次执行发现的 UTF-8 字节转义错误已改为 Unicode 转义并修复。
8. GitHub Pages 已保存为 GitHub Actions 发布来源。
9. Pages 工作流已成功部署，公开地址 `https://k1mjisoo.github.io/67-chat/` 通过本机代理实际返回 HTTP 200。
10. 匿名写入固定 `67` 的事务验收成功并已回滚；实时发布检查返回 `messages`、`rooms` 两行。
11. 实际项目 URL 与公开 publishable key 已保存到 GitHub Actions Variables，正式共享版构建并部署成功。
12. 两个独立浏览器身份在正式公网地址双向收发 67 成功，历史刷新、在线人数 2 → 1、手机尺寸访问均通过。

## 上线结论

**网站已经实际部署，并使用真实共享数据库通过跨用户验收。**

- 聊天室：<https://k1mjisoo.github.io/67-chat/>。
- 源码仓库：<https://github.com/K1Mjisoo/67-chat>。
- 公网验收记录：[LIVE-VERIFICATION.md](LIVE-VERIFICATION.md)。
- 实体手机、独立物理网络及完整防刷尚未验收；部分国内网络访问 GitHub Pages 可能不稳定。
- 专用验收房间「联机验收」保留固定 67 测试消息。

## 后续维护与安全

### GitHub

- 公开仓库 `K1Mjisoo/67-chat` 已完成源码上传和 Pages 发布。
- 后续源码更新继续推送 `main`，Actions 会自动重新构建部署。

不需要提供 GitHub 密码、验证码或数据库密码。请使用官方登录流程。

### Supabase

- 免费项目 `67 chat` 已创建，`supabase/schema.sql` 已执行成功。
- 数据库密码由用户自行设置，未写入项目或对话。
- 浏览器只使用公开 publishable key，实际访问边界由 RLS 与固定 67 约束保证。
- 不提供、也不在前端使用高权限 `service_role`、`sb_secret_` 或数据库密码。

### 最终验收

- 已通过：118 个单元测试、生产构建、25 个浏览器交互测试（3 项按范围跳过）。
- 已通过：GitHub Pages 部署与公开 HTTPS 地址实际访问。
- 已通过：两个独立浏览器身份在同一房间双向收发 `67`，原文未上传。
- 已通过：历史刷新、在线成员离开移除、手机尺寸公网加载。
- 未包含：实体手机、独立物理网络、长期高负载与完整防刷。

详细操作步骤见 [DEPLOY.md](DEPLOY.md)，检查范围见 [TESTING.md](TESTING.md)。
