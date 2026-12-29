# Fatiao Agent 市场索引

[English](./README.md) · **简体中文**

**Fatiao Agent** 的 Skill、Plugin 与 Bot 官方及社区目录索引。

- 主项目：<https://github.com/haoyiyin/fatiaoagent>
- 产品页面：<https://store.steampowered.com/app/1416190/>
- 官方索引：[`official.json`](./official.json)
- 社区索引：由 CI 发布到 `dist` 分支（`tagged.json`、`report.json`、`readmes/`）
- 屏蔽列表：[`blocked.json`](./blocked.json)
- 许可证：[MIT](./LICENSE)

---

## 无需提交 Pull Request

将 Skill、Plugin 或 Bot 收录到社区索引**不需要提交 Pull Request**。只需创建一个公开的 GitHub 仓库，并添加对应的市场 topic。爬虫会自动发现仓库，并每 30 分钟刷新一次索引。

## 1. 创建公开的 GitHub 仓库

根据包类型在仓库根目录放置对应文件：

| 类型 | 根目录必需文件 | GitHub topic |
| --- | --- | --- |
| Skill | 带 YAML frontmatter 的 `SKILL.md` | `fatiao-skill` |
| Plugin | 包含 `"api": 2` 的 `plugin.json` | `fatiao-plugin` |
| Bot | 包含 `"version": 1` 的 `bot.json` | `fatiao-bot` |

一个仓库也可以包含多个包，此时在根目录添加 `fatiao-market.json`：

```json
{
  "version": 1,
  "items": [
    { "kind": "skill", "path": "skills/my-skill" },
    { "kind": "plugin", "path": "plugins/my-plugin" },
    { "kind": "bot", "path": "bots/my-bot" }
  ]
}
```

`path` 是仓库内的相对 POSIX 目录，目录中放置对应类型的包文件。

### Skill 示例：`SKILL.md`

```markdown
---
name: my-skill
description: 技能功能的简短英文描述。
nameZh: 我的技能
descriptionZh: 技能简介
version: 1.0.0
license: MIT
tags: [示例, 助手]
---

# My Skill

在这里写使用说明。
```

`name` 必须是小写 slug（例如 `my-skill`），`description` 为必填项。frontmatter 支持带引号的值、折叠（`>`）与保留换行（`|`）的多行描述，以及行内数组。

### Plugin 示例：`plugin.json`

```json
{
  "api": 2,
  "id": "my-plugin",
  "name": "我的插件",
  "description": "简短描述。",
  "version": "1.0.0",
  "bricks": ["provider", "tools"],
  "permissions": ["net.https"],
  "capabilities": {}
}
```

插件遵循 Fatiao Agent v2 清单规范。请在插件目录中至少提供一个 brick 实现文件，例如 `provider.json`、`tools.json` 或 `ui/client.js`；如果声明了 `i18n` brick，也请提供 `locales.json`（旧版的 `hostLocales.json` 与更早的 `i18n.json` 同样被接受）。

### Bot 示例：`bot.json`

```json
{
  "version": 1,
  "name": "我的 Bot",
  "description": "简短描述。",
  "avatar": "https://example.com/avatar.png",
  "enabledSkills": ["my-skill"],
  "enabledPlugins": ["my-plugin"]
}
```

`avatar` 可以是预设名称、emoji 或 `https://` 图片链接，不允许使用本地文件系统路径。

## 2. 可选：发布 GitHub Release

如果包含原生程序或打包产物，可以创建 GitHub Release 并上传 `.tar.gz`、`.tgz` 或 `.zip` 资源。

- 原生资源文件名建议带平台后缀，例如：
  - `my-skill-darwin-arm64.tar.gz`
  - `my-skill-darwin-x64.zip`
  - `my-skill-win32-x64.zip`
  - `my-skill-linux-x64.tar.gz`
  - `my-skill-linux-arm64.tar.gz`
- 没有平台后缀的资源会归入 `any`。
- 可以在同一 Release 中附带 `SHA256SUMS.txt`（或 `SHA256SUMS`），也可以使用 GitHub 资源自带的 `digest` 字段，方便记录校验值。
- 超过 2 GiB 的资源文件以及校验文件不会被当作包。

如果没有匹配的 Release 资源，爬虫会回退到 `codeload.github.com` 上不可变的 commit 压缩包。

## 3. 添加 topic

给仓库添加以下 topic 之一：

- `fatiao-skill`
- `fatiao-plugin`
- `fatiao-bot`

包含多种包类型的仓库可以同时添加多个 topic。归档仓库、fork 仓库以及 `blocked.json` 中列出的仓库会被排除。

## 4. 等待爬虫或直接测试

定时爬虫每 30 分钟运行一次（每小时第 7 分钟和第 37 分钟），并将社区索引写入 `dist` 分支：

- `tagged.json` — 社区索引
- `report.json` — 爬取摘要、跳过条目和错误信息
- `readmes/` — 为已收录包镜像的 README 文件

如果仓库没有出现，请查看 `dist` 分支中的 `report.json`。被跳过的条目会记录仓库、包类型、子路径和原因。

在等待下一次爬取之前，可以直接在 Fatiao Agent 中通过 `owner/repo` 安装来立即测试或分享。仓库作者无需等待索引更新即可分享仓库引用。

## 官方与社区索引

- **官方索引**（`official.json`）由本仓库维护，每个 artifact 都必须提供 `sha256` 和 `size`。
- **社区索引**（`dist` 分支中的 `tagged.json`）由 GitHub topic 搜索自动生成，与官方索引分开维护。
- 安装任何包之前，Fatiao Agent 都会对下载内容执行本地安装前安全扫描。使用社区包前，请先了解其权限与内容。

---

## 仓库结构

```text
official.json                  精选官方索引
blocked.json                   仓库、所有者及 ID 屏蔽规则
scripts/schema.mjs             Schema 校验器与常量
scripts/search-topics.mjs      GitHub topic 搜索爬虫
scripts/crawl-tagged.mjs       社区索引构建器
scripts/check.mjs              索引校验检查
scripts/selfcheck.mjs          离线自检套件
.github/workflows/ci.yml       校验 CI
.github/workflows/crawl-tagged.yml  定时爬虫，发布到 dist
```

## 本地命令

```bash
npm run check
npm test
node scripts/crawl-tagged.mjs /path/to/out
```
