# Fatiao Agent Market Index

**English** · [简体中文](./README.zh-CN.md)

Official and community catalog index for **Fatiao Agent** skills, plugins, and bots.

- Main project: <https://github.com/haoyiyin/fatiaoagent>
- Product page: <https://store.steampowered.com/app/1416190/>
- Official catalog: [`official.json`](./official.json)
- Community catalog: published by CI to the `dist` branch (`tagged.json`, `report.json`, `readmes/`)
- Block list: [`blocked.json`](./blocked.json)
- License: [MIT](./LICENSE)

---

## No pull request required

You do **not** need to open a pull request to list your Skill, Plugin, or Bot in the community catalog. Publish a public GitHub repository and add one of the market topics. The crawler discovers repositories automatically and refreshes the index every 30 minutes.

## 1. Create a public GitHub repository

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

### Skill example: `SKILL.md`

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

### Plugin example: `plugin.json`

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

### Bot example: `bot.json`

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

`avatar` may be a preset name, an emoji, or an `https://` image URL. Local filesystem paths are not allowed.

## 2. Optionally publish a GitHub Release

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

## 3. Add a topic

Add one of these topics to the repository:

- `fatiao-skill`
- `fatiao-plugin`
- `fatiao-bot`

Repositories with multiple package types can carry multiple topics. Archived repositories, forks, and repositories listed in `blocked.json` are excluded.

## 4. Wait for the crawler or test directly

The scheduled crawler runs every 30 minutes (at minute 7 and 37) and writes the community index to the `dist` branch:

- `tagged.json` — community catalog
- `report.json` — crawl summary, skipped entries, and errors
- `readmes/` — mirrored README files for indexed packages

If your repository does not appear, check `report.json` in the `dist` branch. Skipped entries include the repository, package kind, subpath, and reason.

For immediate testing or sharing before the next crawl, install directly from `owner/repo` in Fatiao Agent. Owners can share a repository reference right away without waiting for indexing.

## Official vs. Community

- **Official catalog** (`official.json`) is curated in this repository. Every artifact requires a `sha256` and `size`.
- **Community catalog** (`tagged.json` in `dist`) is generated automatically from public GitHub topic searches. It is separate from the official list.
- Before installing any package, Fatiao Agent runs a local pre-install safety scan on the downloaded files. Review community packages and their permissions before use.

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
