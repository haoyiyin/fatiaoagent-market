# Fatiao Agent Market Index

Official and community catalog index for **Fatiao Agent** skills, plugins, and bots.

- Main project: <https://github.com/haoyiyin/fatiaoagent>
- Product page: <https://store.steampowered.com/app/1416190/>
- Official catalog: [`official.json`](./official.json)
- Community catalog: published by CI to the `dist` branch (`tagged.json`, `report.json`, `readmes/`)
- Block list: [`blocked.json`](./blocked.json)
- License: [MIT](./LICENSE)

---

## English Guide

### No pull request required

You do **not** need to open a pull request to list your Skill, Plugin, or Bot in the community catalog. Publish a public GitHub repository and add one of the market topics. The crawler discovers repositories automatically and refreshes the index every 30 minutes.

### 1. Create a public GitHub repository

Choose the package type that matches what you built:

| Type | Required file at repo root | GitHub topic |
| --- | --- | --- |
| Skill | `SKILL.md` with YAML frontmatter | `fatiao-skill` |
| Plugin | `plugin.json` with `"api": 2` | `fatiao-plugin` |
| Bot | `bot.json` with `"version": 1` | `fatiao-bot` |

A repository can also contain multiple packages. Add a root `fatiao-market.json` file:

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

Each `path` is a relative POSIX directory inside the repository containing the matching package file.

#### Skill example: `SKILL.md`

```markdown
---
name: my-skill
description: A short description of what this skill does.
nameZh: 我的技能
descriptionZh: 技能简介
version: 1.0.0
license: MIT
tags: [example, helper]
---

# My Skill

Usage notes go here.
```

`name` must be a lowercase slug such as `my-skill`. `description` is required. The frontmatter supports quoted values, folded (`>`) and literal (`|`) multiline descriptions, and inline arrays.

#### Plugin example: `plugin.json`

```json
{
  "api": 2,
  "id": "my-plugin",
  "name": "My Plugin",
  "description": "A short description.",
  "version": "1.0.0",
  "bricks": ["provider", "tools"],
  "permissions": ["net.https"],
  "capabilities": {}
}
```

Plugins use the Fatiao Agent v2 manifest rules. Include at least one brick implementation file in the plugin directory, such as `provider.json`, `tools.json`, or `ui/client.js` (and for the `i18n` brick, a `locales.json` file — the legacy `hostLocales.json` and the older `i18n.json` are also accepted).

#### Bot example: `bot.json`

```json
{
  "version": 1,
  "name": "My Bot",
  "description": "A short description.",
  "avatar": "https://example.com/avatar.png",
  "enabledSkills": ["my-skill"],
  "enabledPlugins": ["my-plugin"]
}
```

`avatar` may be an emoji, a preset name, or an `https://` image URL. Local filesystem paths are not allowed.

### 2. Optionally publish a GitHub Release

If you upload native or bundled payloads, create a GitHub Release with `.tar.gz`, `.tgz`, or `.zip` assets.

- Use platform suffixes in asset names for native payloads, for example:
  - `my-skill-darwin-arm64.tar.gz`
  - `my-skill-darwin-x64.zip`
  - `my-skill-win32-x64.zip`
  - `my-skill-linux-x64.tar.gz`
  - `my-skill-linux-arm64.tar.gz`
- Assets without a platform suffix are indexed under `any`.
- Include `SHA256SUMS.txt` (or `SHA256SUMS`) next to the assets, or use GitHub's asset `digest` field, so checksums can be recorded.
- Assets larger than 2 GiB and checksum files are ignored as packages.

When no matching release asset is available, the crawler records an immutable commit tarball fallback from `codeload.github.com`.

### 3. Add a topic

Add one of these topics to the repository:

- `fatiao-skill`
- `fatiao-plugin`
- `fatiao-bot`

Repositories with multiple package types can carry multiple topics. Archived repositories, forks, and repositories listed in `blocked.json` are excluded.

### 4. Wait for the crawler or test directly

The scheduled crawler runs every 30 minutes (at minute 7 and 37) and writes the community index to the `dist` branch:

- `tagged.json` — community catalog
- `report.json` — crawl summary, skipped entries, and errors
- `readmes/` — mirrored README files for indexed packages

If your repository does not appear, check `report.json` in the `dist` branch. Skipped entries include the repository, package kind, subpath, and reason.

For immediate testing or sharing before the next crawl, install directly from `owner/repo` in Fatiao Agent. Owners can share a repository reference right away without waiting for indexing.

### Official vs. Community

- **Official catalog** (`official.json`) is curated in this repository. Every artifact requires a `sha256` and `size`.
- **Community catalog** (`tagged.json` in `dist`) is generated automatically from public GitHub topic searches. It is separate from the official list.
- Before installing any package, Fatiao Agent runs a local pre-install safety scan on the downloaded files. Review community packages and their permissions before use.

---

## 中文指南

### 无需提交 Pull Request

将 Skill、Plugin 或 Bot 收录到社区索引**不需要提交 Pull Request**。只需创建一个公开的 GitHub 仓库，并添加对应的市场 topic。爬虫会自动发现仓库，并每 30 分钟刷新一次索引。

### 1. 创建公开的 GitHub 仓库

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

#### Skill 示例：`SKILL.md`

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

#### Plugin 示例：`plugin.json`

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

#### Bot 示例：`bot.json`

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

`avatar` 可以是 emoji、预设名称或 `https://` 图片链接，不允许使用本地文件系统路径。

### 2. 可选：发布 GitHub Release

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

### 3. 添加 topic

给仓库添加以下 topic 之一：

- `fatiao-skill`
- `fatiao-plugin`
- `fatiao-bot`

包含多种包类型的仓库可以同时添加多个 topic。归档仓库、fork 仓库以及 `blocked.json` 中列出的仓库会被排除。

### 4. 等待爬虫或直接测试

定时爬虫每 30 分钟运行一次（每小时第 7 分钟和第 37 分钟），并将社区索引写入 `dist` 分支：

- `tagged.json` — 社区索引
- `report.json` — 爬取摘要、跳过条目和错误信息
- `readmes/` — 为已收录包镜像的 README 文件

如果仓库没有出现，请查看 `dist` 分支中的 `report.json`。被跳过的条目会记录仓库、包类型、子路径和原因。

在等待下一次爬取之前，可以直接在 Fatiao Agent 中通过 `owner/repo` 安装来立即测试或分享。仓库作者无需等待索引更新即可分享仓库引用。

### 官方与社区索引

- **官方索引**（`official.json`）由本仓库维护，每个 artifact 都必须提供 `sha256` 和 `size`。
- **社区索引**（`dist` 分支中的 `tagged.json`）由 GitHub topic 搜索自动生成，与官方索引分开维护。
- 安装任何包之前，Fatiao Agent 都会对下载内容执行本地安装前安全扫描。使用社区包前，请先了解其权限与内容。

---

## Repository Layout

```text
official.json                  Curated official catalog
blocked.json                   Repository, owner, and id block rules
scripts/schema.mjs             Schema validators and constants
scripts/search-topics.mjs      GitHub topic search crawler
scripts/crawl-tagged.mjs       Community catalog builder
scripts/check.mjs              Catalog validation check
scripts/selfcheck.mjs          Offline selfcheck suite
.github/workflows/ci.yml       Validation CI
.github/workflows/crawl-tagged.yml  Scheduled crawler publishing to dist
```

## Local Commands

```bash
npm run check
npm test
node scripts/crawl-tagged.mjs /path/to/out
```
