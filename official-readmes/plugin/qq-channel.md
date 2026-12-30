# QQ 渠道 / QQ Channel

Fatiao 的独立 QQ 机器人渠道插件（`qq-channel`）。完全自包含在
`channel-plugins/qq-channel/` 内，不随桌面端/WebUI 安装包捆绑，通过社区市场分发。

A standalone Fatiao QQ Bot channel plugin. It is completely self-contained under
`channel-plugins/qq-channel/` and distributed through Community Market rather
than bundled with the desktop/WebUI installers.

## 功能 / Features

- **官方 QQ 开放平台 (API v2)**：WebSocket 网关 + HTTPS OpenAPI，不需要第三方协议客户端。
- **扫码绑定**：用手机 QQ 扫描二维码即可创建/绑定 Bot，自动加密解密 AppSecret。
- **手动凭据**：在插件配置页填写 `AppID` / `AppSecret` 并连接（密钥只保存在本机数据目录，界面仅显示掩码）。
- **多账号 + 多 Bot 绑定**：一个发条 Bot 可以拥有多个 QQ 账号；每个 QQ 账号只能绑定到一个发条 Bot；重新绑定会干净迁移。
- **双向审批**：QQ 消息里的审批回复（1/2/3/0、允许/拒绝）与桌面弹窗互通。
- **主会话路由**：来自某个发条 Bot 的 QQ 对话路由到该 Bot 的主会话（`default` → `main`，其他 → `main_<botId>`），共享记忆与技能。
- **出站文件发送**：`MEDIA:` 行与 `artifact.import` 结果自动发送；拒绝发送任何数据根下 `agent/`、`bots/channels/`、`bots/credentials/` 文件。
- **升级迁移**：首次加载时只读迁移旧版 `<dataRoot>/bots/channels/qq/` 与
  `<dataRoot>/bots/channels/bindings.json`（只复制不删除，回滚安全）。

## 安装 / Install

1. 在发条「插件 → 市场」中安装 `qq-channel`，或在插件管理页启用。
2. 打开插件的配置页（全局插件页会自动显示 Bot 选择器；从某个 Bot 的插件页进入时只管理该 Bot 的 QQ 账号）。
3. 点「添加 QQ 账号」，再选择「扫码绑定」（推荐）或展开「手动填写凭据」。

## 配置项 / Configuration

- `AppID` / `AppSecret`：来自 [QQ 开放平台](https://q.qq.com/qqbot/openclaw/)。
- 私聊策略：`allowlist`（默认，拒绝所有未授权发送者）或 `open`。
- 允许的用户 ID：每行一个 `user_openid` / `member_openid`；被拦截的发送者可在卡片上一键允许。
- QQ 渠道开关：每个 Bot 的插件开关独立生效——停用某个 Bot 的插件只会断开该 Bot 的 QQ 账号，不影响其他 Bot。

## 数据目录 / Data Layout

所有运行数据都在插件自己的数据目录，便于卸载/清理：

```
<dataRoot>/agent/plugins/qq-channel/data/
  config.json        渠道开关 / baseUrl
  bots.json          QQ 账号列表（含凭据，仅后端读取，界面永远只收到掩码）
  bindings.json      { version: 1, bindings: [{ accountId, botId }] }
  state.json         每个账号的最近错误 / 最近入站 / 被拦截发送者
  sessions.json      会话上下文路由
  session-ids.json   粘性会话 ID
  rooms.json         /new 轮换计数
  outbox.json        限流重试队列
  delivered.json     去重窗口
  sessions/          每个会话的 QQ 元数据
  migrated-v1.json   旧版只读迁移完成标记
```

## 开发与自检 / Development

```bash
node channel-plugins/qq-channel/backend.selfcheck.mjs
node --import tsx channel-plugins/qq-channel/backend.selfcheck.mjs
node apps/desktop/scripts/privacy-scan.mjs --dir channel-plugins/qq-channel
```

Selfcheck 覆盖：严格 manifest 校验、UI 干跑（`plugin.config` 座位注册）、旧版只读迁移幂等、
一个发条 Bot 多 QQ 账号绑定、`bot-plugin-changed` / `bot-deleted` 生命周期、
`registerChannel` 适配器表面、PORT A 服务与密钥掩码、以及 `start()/stop()` 无泄漏定时器。

## 许可 / Notices

二维码编码器来自 Project Nayuki 的 MIT 许可实现，详见 `NOTICE`。
