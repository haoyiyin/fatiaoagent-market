# wechat-channel（微信频道）

> Fatiao / 发条 的**独立微信渠道插件**（Community Market 分发，不随桌面端打包）。
> Community-distributed **WeChat channel plugin** for Fatiao. It is NOT bundled
> into the desktop / WebUI installers.

微信渠道插件把你自己的微信号接入 Fatiao Bot：扫码登录后，微信里的消息会进入
Bot 的会话，Bot 的回复（含文件）会直接发回微信。

The plugin connects your own WeChat account to a Fatiao Bot. After a QR sign-in,
incoming WeChat messages reach the Bot's conversation and the Bot's replies —
including files — are delivered back to WeChat.

---

## 功能 / Features

- **二维码扫码登录**：用微信号扫码即可完成登录，不需要填写 AppID/AppSecret。
  **QR sign-in**: scan with the WeChat account you want to connect.
- **一个 Bot 可绑定多个微信号**：同一 Fatiao Bot 可以同时拥有多个微信账号；
  每个账号各自独立登录、独立白名单、独立重连。One host bot can own **several**
  WeChat accounts at once; each account has its own credentials, allowlist and
  poller. One WeChat account belongs to exactly one bot.
- **多 Bot 分配**：不同 Bot 绑定不同微信号，互不影响；在某个 Bot 上停用本插件
  只会断开那个 Bot 的微信号。Different bots keep separate accounts; disabling
  the plugin for one bot never stops another bot's sessions.
- **白名单与审批回复**：默认白名单（扫码的微信号本人永远放行），拒绝时会记录
  最近被拦截的发送者并提供「允许此发送者」；审批卡片可用文字回复。Allowlist
  by default (the account that scanned is always allowed), a one-click “allow
  this sender” for the last blocked peer, and plain-text approval replies.
- **出站文件**：Bot 生成文件后可通过 `agent` 的出站能力直接发到微信。Outbound
  file sending, bounded by the channel's `maxFileMB`.
- **会话与桌面共享**：微信消息路由到 Bot 的**主会话**，与桌面窗口看到的是同一
  段对话与记忆。Messages route into the bot's main chat, sharing one session and
  memory with the desktop UI.

## 安装 / Install

1. 打开 Fatiao → 插件市场（Community Market），搜索 **微信渠道 / WeChat Channel**
   并安装。Open Fatiao → Community Market, search for this pack and install it.
2. 打开 `设置 → 插件`，在**插件管理**中启用它（全局开关）。Enable the pack in
   `Settings → Plugins`.
3. 进入某个 Bot 的 **Plugins（插件）** 标签，打开「微信渠道」。在 Bot 的插件面板
   里添加账号会**自动绑定到该 Bot**。Open a bot's **Plugins** tab → WeChat
   Channel; adding an account there binds it to that bot automatically.
4. 点击「添加微信账号」→ 用手机微信扫描二维码 → 在手机上确认登录。
   Click **Add WeChat account** → scan the QR with mobile WeChat → confirm.

> 从桌面端旧版（内置渠道）升级时，插件会在首次启动时**只读**复制
> `<dataRoot>/bots/channels/wechat/` 与 `bindings.json` 到自己的数据目录，
> 旧目录不会被删除或修改，可随时回滚。Upgrading from the built-in channel
> migrates the legacy store **read-only**; the old directory is left untouched.

## 数据位置 / Where data lives

```
<dataRoot>/bots/channels/wechat/                       legacy store (read-only)
<dataRoot>/agent/plugins/wechat-channel/data/
  config.json            渠道设置（总开关 / 分片 / 文件大小）
  bots.json              微信账号列表
  bindings.json          accountId -> host botId
  session-ids.json       粘性会话映射
  rooms.json             /new 轮换计数
  outbox.json            发送重试队列
  accounts/<账号ID>/      每个账号的凭据 / 游标 / 会话（不共享）
```

微信登录令牌只保存在插件自己的数据目录，**不会**出现在渲染进程、UI 响应或
日志里。WeChat tokens stay inside the pack's own data dir and are never returned
to the renderer.

## 常见问题 / FAQ

- **二维码过期**：重新点击「扫码登录」。过期会自动换一张，最多刷新 3 次。
  Expired QR → click **Sign in with QR** again (it refreshes up to 3 times).
- **收不到消息**：确认该账号已绑定 Bot，且该 Bot 的「微信渠道」插件开关是打开
  的；绑定但不是登录状态时，「状态」会显示「需要配置」。No messages? Check the
  account is bound and the pack is enabled for that bot.
- **发送失败 / 被限流**：消息会进入重试队列，按轮询节奏自动补发；限流会退避
  一段时间而不是丢弃。Failed sends are retried from the outbox.
- **退出登录**：账号卡片上的「退出登录」会清除该账号的令牌，需要重新扫码。
  **Sign out** clears that account's token only.

## 安全说明 / Security notes

- 登录链接只接受 `https:`，并通过宿主的 `require('electron')` 调用
  `shell.openExternal`；`javascript:` / `file:` / `http:` 等一律拒绝。
  Login URLs must be `https:` and are opened through the host's
  `require('electron').shell.openExternal`.
- 微信接口只与该厂商域名通信；媒体下载的 `full_url` 必须与 CDN 同源，否则按
  加密参数重建（防 SSRF）。Media `full_url` must match the CDN origin.
- 插件不会读取或发送 `<dataRoot>/agent`、`bots/channels`、`bots/credentials`
  下的任何文件。Nothing under the credential / channel directories is sendable.

## 许可 / License

本插件随 Fatiao 一同发布；二维码编码器来自 Project Nayuki 的 MIT 实现（见
`NOTICE`）。This pack ships with Fatiao; the QR encoder is Project Nayuki's MIT
implementation (see `NOTICE`).
