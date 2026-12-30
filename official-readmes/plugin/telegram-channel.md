# Telegram Channel / Telegram 渠道

A standalone Fatiao plugin (API 2) that connects Fatiao bots to Telegram through
the official Bot API. It lives outside the bundled desktop plugins and is
distributed through the Fatiao Community Market.

独立 Fatiao 插件（API 2），通过 Telegram 官方 Bot API 把 Fatiao Bot 连接到
Telegram。插件独立分发（社区市场），不会打入桌面端或 WebUI 安装包。

## Features / 功能

- Connect with a Bot Token from `@BotFather` (no QR flow needed).
- Bind multiple Telegram bot accounts to one Fatiao Bot, and distribute accounts
  across different Fatiao Bots. Removing or disabling the plugin on one Fatiao Bot
  only stops that bot's Telegram accounts.
- Bidirectional chat: incoming private/group messages route to the bound Fatiao
  bot's main chat; replies, progress lines and `MEDIA:` / artifact files go back
  via Telegram.
- Inline approval buttons inside Telegram for Fatiao tool approvals.
- Allowlist policy per account (`@username` or numeric Telegram user id), with a
  one-click "allow this sender" action after a blocked message.
- Outbound files through `channel.send_file` / the Telegram `send-file` tool.
- Optional custom Bot API base URL / proxy.
- Raw bot tokens never leave the backend: the UI only sees a masked token hint
  and verified `@username`.

## Setup / 使用步骤

1. Open Telegram and chat with [@BotFather](https://t.me/BotFather).
2. Send `/newbot`, choose a display name and a username ending in `bot`.
3. Copy the HTTP API token BotFather returns (looks like `123456789:AA…`).
4. In Fatiao open **Plugins → Telegram Channel** (or a Bot's **Plugins** tab),
   select the Fatiao Bot you want to bind, click **Add Telegram bot**, paste the
   token and click **Save and connect** (or **Verify token** first).
5. Send a private message to your Telegram bot. An empty allowlist is
   fail-closed: the first blocked sender appears with an **Allow this sender**
   button, or add your numeric Telegram user id / `@username` in the policy box
   first.
6. Optional: set a custom Telegram Bot API base URL (reverse proxy) under
   **Channel and API settings**.

中文步骤：

1. 在 Telegram 里打开 [@BotFather](https://t.me/BotFather)。
2. 发送 `/newbot`，按提示设置显示名和以 `bot` 结尾的用户名。
3. 复制 BotFather 返回的 HTTP API Token（形如 `123456789:AA…`）。
4. 在 Fatiao 打开「插件 → Telegram 渠道」（或某个 Bot 的「插件」页），选择要
   绑定的 Fatiao Bot，点「添加 Telegram 机器人」，粘贴 Token 后点「保存并连接」
   （也可先点「验证令牌」）。
5. 给这个 Telegram 机器人发私聊消息。空白名单默认全部拒绝：第一次被拦截的
   发送者会出现「允许此发送者」按钮；也可以提前在白名单里填数字用户 ID 或
   `@用户名`。
6. 可选：在「通道与 API 设置」里填写自定义 Telegram Bot API 地址（反向代理）。

## Data & migration / 数据与迁移

Plugin data lives under `<dataRoot>/agent/plugins/telegram-channel/data/`:

```
bots.json          Telegram bot accounts (tokens, allowlists, runtime facts)
bindings.json      { version: 1, bindings: [{ accountId, botId }] }
config.json        channel settings (enabled / baseUrl)
state.json         per-account rate-limit cooldown
sync.json          getUpdates cursor per account
session-ids.json   sticky session ids
rooms.json         /new rotation counters
sessions.json      channel session context registry
outbox.json        retry queue for replies that hit Telegram flood control
migrated-v1.json   one-time legacy migration marker
```

On first start the plugin performs a **read-only, idempotent** migration from the
legacy `<dataRoot>/bots/channels/telegram/` directory (including `bots.json`,
`config.json`, `session-ids.json`, `rooms.json`, `outbox.json`, poller state and
`accounts/`) and imports `channel === 'telegram'` rows from the legacy
`<dataRoot>/bots/channels/bindings.json`. The legacy directory is never modified
or deleted, so rolling back to an older build is safe.

首次启动会从旧版 `<dataRoot>/bots/channels/telegram/` **只读**迁移一次（包括
`bots.json`、`config.json`、会话映射、发件箱、轮询游标与 `accounts/`），并导入旧
`bindings.json` 中 `channel === 'telegram'` 的绑定关系。旧目录不会被修改或删除，
回滚安全；迁移完成后写入 `migrated-v1.json`，后续启动不会重复覆盖。

## Permissions / 权限

- `net.https` — Telegram Bot API requests.
- Manifest bricks: `ui` (`ui/client.js`) and `i18n` (`locales.json`).
