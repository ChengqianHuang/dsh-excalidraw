# dsh-excalidraw

[简体中文](README.md) · **English** · [Latest release](https://github.com/ChengqianHuang/dsh-excalidraw/releases/latest) · [Report an issue](https://github.com/ChengqianHuang/dsh-excalidraw/issues)

Draw in Excalidraw in the **DSH right sidebar**, preview diagrams in a conversation, and keep editable `.excalidraw` files alongside your code. You can sketch on your own or ask the DSH agent to review your saved diagram. Drawing, local imports, exports, and version recovery all work without an Excalidraw+ account.

## Installation

You need Node.js 22.19 or later and DSH `>=0.2.1-rc.1 <0.4.0`. For the web profile, replace `desktop` with `web` in the commands below.

**Upgrading from v1.1.2 or earlier?** Wait for saves to finish, note any custom settings such as the scene directory, and close DSH. If your profile has `dsh-excalidraw-plus` installed, remove it first. Both packages use the same plugin ID. Keep only one enabled. Scenes and history stay in your workspace under `.dsh/excalidraw/` by default. Check any custom directory after installation.

```sh
dsh plugin --profile desktop remove dsh-excalidraw-plus
```

Choose one installation method. This project uses `@chengqianhuang/dsh-excalidraw`. Upstream maintains the old name on npm.

**Install a local package** from the download directory. Substitute the actual filename if needed.

```sh
dsh plugin --profile desktop add ./chengqianhuang-dsh-excalidraw-1.2.0.tgz
```

**Install from npm** once the [npm registry](https://registry.npmjs.org/@chengqianhuang%2Fdsh-excalidraw) lists the version.

```sh
dsh plugin --profile desktop add "@chengqianhuang/dsh-excalidraw@1.2.0"
```

**Install the development build from GitHub** to track `main`.

```sh
dsh plugin --profile desktop add "github:ChengqianHuang/dsh-excalidraw#main"
```

After installation, restart DSH, open a conversation in a workspace, and select **Excalidraw** in the right sidebar. The conversation preview is read-only. Use the sidebar to edit. If the tab is missing, check that **Settings → Plugins → Excalidraw Scenes** is enabled in the active profile.

**To inspect a large diagram**, double-click an element in the preview to zoom in. Double-click empty space to fit the diagram or click the zoom percentage in the lower right to return to 100%.

> In [v1.0.0](https://github.com/ChengqianHuang/dsh-excalidraw/releases/tag/v1.0.0), the canvas hint applies globally. Per-conversation hints and the command to fit labels and align arrows were added after that release.

## Try the order service diagram

![Three arrows leave the order service at separate points and lead to the inventory service, order database, and audit log](docs/examples/orders.en.svg)

[Editable example](docs/examples/orders.en.excalidraw) · [View the exported SVG](docs/examples/orders.en.svg)

1. Open the example on GitHub, click **Download raw file**, and save it as `orders.excalidraw` in the root of your current workspace.
2. Send the following request in DSH. If you already have an `orders` scene, choose a different `slug` to avoid replacing it.

   > Use `excalidraw_import` to import `orders.excalidraw` from the workspace with the `slug` set to `orders`.

3. Select `orders` in the sidebar. Add “Retry on failure” to the order service label. Once **Saving…** disappears, ask the agent a design question.

   > Read `orders` with `excalidraw_current`. If the database write succeeds but the audit log fails, how can we retry without creating a duplicate order?

To start with a blank canvas, click **New**, enter a name, and click **Create**. By default, the editor autosaves the example to `.dsh/excalidraw/orders.excalidraw` and leaves the downloaded file untouched.

## Use a diagram in a conversation

**DSH readable** is off by default. Turning it on adds a hint asking the agent in this conversation to read the canvas before answering questions about it. The hint contains no diagram content. Each conversation has its own setting. Switching back restores that setting until you restart the host or reload the plugin.

Turning it off removes the hint the next time DSH builds the prompt. Existing messages remain in the conversation. **The switch only controls the hint.** All five tools remain available, and conversations in the same workspace share scene files.

| Tool | What it does |
| --- | --- |
| `excalidraw_current` | Summarizes up to 80 elements from a saved scene. If you omit `slug` and the editor has reported no active scene, it returns the most recently saved scene with `active: false`. |
| `excalidraw_import` | Imports a workspace `.excalidraw` or `.json` file or an inline scene. Reusing a slug replaces the entire scene. |
| `excalidraw_open` | Asks the sidebar to open a scene. If the view stays put, open Excalidraw and select the scene manually. |
| `excalidraw_export` | Exports a scene as SVG. Omitting `slug` exports the most recently saved scene, which may differ from the active canvas. For PNG, click **PNG** in the preview toolbar. |
| `excalidraw_refresh` | Fetches an Excalidraw+ scene by ID. Only remote refresh requires [Excalidraw+ credentials](TUTORIAL.md). |

## Fit labels and align arrows

Open the menu in the upper left of the canvas and choose **Fit labels and align bound arrows**. The editor measures bound text with the current font, expands unrotated rectangles, diamonds, and ellipses as needed, and spaces arrow endpoints along each edge. Use Excalidraw’s undo command to revert the change. Ordinary bends stay in place. You still position neighboring shapes and route long arrows around obstacles yourself.

When fitting labels, the plugin uses **24px** for missing node label sizes and raises sizes below **20px** to 20px. It preserves larger sizes, reserves 12px of space on each side, and adjusts shapes and arrows to match. Standalone headings and arrow captions keep their sizes. Drawing or opening a saved scene never runs this command automatically.

For `excalidraw_import`, fitting is on by default for inline `scene` documents and off for files imported by `path`. Override either default with `optimize: true` or `optimize: false`. When generating a scene, give each element a unique ID. Bind labels with `containerId` and arrow endpoints with `startBinding.elementId` and `endBinding.elementId`.

## Save conflicts and recovery

- **On a save conflict**, the editor pauses writes. Save a separate copy of any local edits you want to keep before clicking **Load the new version**. Reloading discards unsaved changes.
- **To restore a version**, switch to the target scene and open **History**. Review how many elements were added, changed, or removed. **Restore version** replaces the entire scene, including images and canvas settings. You can also recover deleted scenes from this list.
- **Before committing to Git**, consider adding `.dsh/excalidraw/.history/` to the workspace’s `.gitignore`. The plugin saves copies before overwrites and deletions. These may contain sensitive data. Each workspace keeps up to 30 snapshots across all scenes, targeting 64 MiB in total and always retaining the newest one. Direct edits by external programs do not trigger backups.

## Further reading

Change the scene directory and refresh interval under **Settings → Plugins → Excalidraw Scenes**.

[Tutorial](TUTORIAL.md) · [API contract](docs/CONTRACT.md) · [Architecture (Chinese)](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

## License and credits

Copyright (c) 2026 dsh-excalidraw contributors

This project originated from [DinyDiny/dsh-excalidraw](https://github.com/DinyDiny/dsh-excalidraw) and is independently maintained here under the [MIT License](LICENSE). Retain the original copyright and permission notices in all copies or substantial portions of the software.

Thanks to [tokenaissance/dsh-excalidraw](https://github.com/tokenaissance/dsh-excalidraw) for the early DSH plugin implementation and to [Excalidraw](https://github.com/excalidraw/excalidraw) for the editor. See the [third-party notices](THIRD_PARTY_NOTICES.md) for bundled font licenses.
