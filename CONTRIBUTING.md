<p align="center">
  <b>English</b> · <b>中文</b> — both languages are welcome in issues, discussions and pull requests.
</p>

# Contributing to dsh-excalidraw

Thanks for taking a look. This is a small, deliberately boring codebase: two halves that talk through one contract, and a pure renderer both of them share.

## Ground rules

- **`docs/CONTRACT.md` is normative.** Changing a route, a scene-store rule or a config key means changing the contract in the same pull request, plus the tests that pin it.
- **Never edit `client.js` by hand.** It is generated from `src/` by `scripts/build-client.mjs`; a stale bundle fails `npm test`. Edit the sources and run `npm run build`.
- **The renderer stays pure and deterministic.** `src/renderer.mjs` is used by the sidebar tab, the file viewer, the export tool and the fidelity tests — no DOM, no network, no `Date.now()` in output.
- **The suite must stay offline.** No network, no `~/.dsh`, no user font directory. Tests that need a host are stubbed under `test/stubs/`.

## Setup

```sh
npm install
npm run build      # fonts data → editor assets → client.js
npm test           # fonts --check + node --test
```

Node.js `>= 22.19` is required. The suite is zero-dependency; the build needs `esbuild`, `@excalidraw/excalidraw` and React (dev dependencies only).

See [the architecture guide](docs/ARCHITECTURE.md) for the DSH integration boundaries. Run `npm run lint`, `npm run format:check` and `npm run verify` with development dependencies installed.

## Where things live

| Path | Notes |
| --- | --- |
| `index.js`, `lib/` | Host half: cordis plugin, routes, tools, store, MCP, fonts |
| `src/client.mjs` | `conversation.view` and optional preview integration |
| `src/editor/` | The right-sidebar editor tab (the only place that imports Excalidraw) |
| `src/renderer.mjs` | Deterministic scene → SVG |
| `src/fonts-data.mjs` | Generated from `fonts/MANIFEST.json`; `node scripts/gen-fonts-data.mjs --check` |
| `scripts/` | Build, asset copy, font generation, CLI renderer |
| `docs/` | Contract, design, fidelity, per-half implementation notes |

## Pull requests

1. Keep the change focused; describe the user-visible effect in the PR.
2. If you touched `src/`, run `npm run build` and commit the regenerated `client.js`.
3. Run `npm test`. The suite is green on Windows too, so a failure is a real failure.
4. If you changed rendering, include a before/after measurement or a scene file; `npm run render -- <scene.json> <out.svg>` is the quickest way to share one.
5. Keep [English](README.en.md) and [Chinese](README.md) installation steps, examples, and feature descriptions in sync. Update both `locale/en.json` and `locale/zh.json` when changing UI copy.

## Releasing

Publish only `@chengqianhuang/dsh-excalidraw`. Follow the [publishing guide](docs/PUBLISHING.md) for the first upload, profile migration and later releases. Run npm authentication in your own terminal. Keep credentials and verification codes out of commits, issues and chat. The community catalog reviews each repository separately.

## Reporting bugs

Include the output of `GET /excalidraw/api/health`, the DSH version, the OS, and — for rendering problems — the scene file or a minimal JSON document that shows it. `.dsh/excalidraw/client-diagnostic.log` collects the browser-side side of connection problems.

---

# 参与贡献

欢迎看看代码，也欢迎用中文提 issue、参与讨论或提交 PR。这是一个刻意做得很“无聊”的小代码库：两半通过同一份约定通信，共享一个纯函数渲染器。

## 基本规则

- **`docs/CONTRACT.md` 是规范。** 改路由、场景存储规则或配置键，就要在同一个 PR 里改约定，并补上锁定它的测试。
- **不要手改 `client.js`。** 它由 `scripts/build-client.mjs` 从 `src/` 生成；过期的 bundle 会让 `npm test` 失败。改源码，再跑 `npm run build`。
- **渲染器保持纯函数、确定性。** `src/renderer.mjs` 同时被侧边栏、文件查看器、导出工具和保真度测试使用——不碰 DOM、不联网、输出里不出现 `Date.now()`。
- **测试必须离线。** 不联网、不碰 `~/.dsh`、不碰用户字体目录。需要宿主的部分在 `test/stubs/` 里打桩。

## 开发环境

```sh
npm install
npm run build      # 字体数据 → 编辑器资源 → client.js
npm test           # 字体检查 + node --test
```

需要 Node.js `>= 22.19`。测试零依赖；构建需要 `esbuild`、`@excalidraw/excalidraw` 和 React（都只是 devDependencies）。

[架构说明](docs/ARCHITECTURE.md) 介绍插件边界。安装开发依赖后可运行 `npm run lint`、`npm run format:check` 和 `npm run verify`。

## 目录说明

| 路径 | 说明 |
| --- | --- |
| `index.js`、`lib/` | 宿主一半：cordis 插件、路由、工具、存储、MCP、字体 |
| `src/client.mjs` | `conversation.view` 与可选预览集成 |
| `src/editor/` | 右侧边栏编辑器标签页（唯一引入 Excalidraw 的地方） |
| `src/renderer.mjs` | 确定性的“场景 → SVG” |
| `src/fonts-data.mjs` | 由 `fonts/MANIFEST.json` 生成；`node scripts/gen-fonts-data.mjs --check` |
| `scripts/` | 构建、资源拷贝、字体生成、命令行渲染 |
| `docs/` | 约定、设计、保真度、各半实现笔记 |

## 提 PR

1. 改动尽量聚焦，在 PR 里写清楚用户能看到的变化。
2. 动了 `src/` 就跑 `npm run build`，并把重新生成的 `client.js` 一起提交。
3. 跑 `npm test`。Windows 上现在同样全绿，所以失败就是真失败。
4. 改了渲染就附上前后对比或一个场景文件；`npm run render -- <scene.json> <out.svg>` 是最快的分享方式。
5. 同步维护[中文版](README.md)和[英文版](README.en.md)的安装步骤、示例和功能说明。修改界面文案时同步更新 `locale/zh.json` 和 `locale/en.json`。

## 发布

仅发布 `@chengqianhuang/dsh-excalidraw`。首次上传、旧版迁移和后续发布流程见[发布指南](docs/PUBLISHING.md)。请在自己的终端中完成 npm 验证，凭据和验证码请勿写入提交、议题或聊天。社区目录按仓库单独审核。

## 报 Bug

附上 `GET /excalidraw/api/health` 的输出、DSH 版本、操作系统；如果是渲染问题，再附场景文件或能复现的最小 JSON。`.dsh/excalidraw/client-diagnostic.log` 里记录了连接问题在浏览器侧的那一半。
