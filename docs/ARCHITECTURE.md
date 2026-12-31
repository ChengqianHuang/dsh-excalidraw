# DSH 插件架构

插件跟随 DSH 启用和卸载。DSH 提供会话、工作区、页面插槽、React、语言、工具注册与请求校验。插件负责在这些边界内读写和展示 Excalidraw 文档。安装入口、配置和 HTTP 约定见 [CONTRACT.md](CONTRACT.md)。

## 一笔编辑如何落盘

1. `src/editor/plugin.mjs` 注册右侧栏。每个会话的 `surface.mjs` 挂载一个编辑器，首次显示才初始化 Excalidraw。切换会话会重新挂载。
2. `use-editor-scene.mjs` 连接 React 和 `controller.mjs`。控制器接收画布变化，等待 700 ms 后由官方 SDK 序列化整张图。工具栏操作先等保存完成，包括请求期间新画的笔画。
3. `src/shared/api.mjs` 解析宿主 URL，编辑器请求携带会话、画布标识和读取时的版本。宿主在 `lib/routes.js` 校验请求，`lib/host/workspaces.js` 按会话解析工作区。同一工作区的多个会话共享场景文件。
4. `lib/store.js` 在工作区锁内检查磁盘版本，保存旧版，再依次原子替换场景、元数据和索引。每个文件独立替换，整个目录没有跨文件事务。索引更新后，预览和其他编辑器轮询到新的工作区修订号。
5. `src/client.mjs` 和 `src/viewer/` 负责对话预览和可选文件查看器。预览与宿主 SVG 导出共用 `src/renderer.mjs`，无需启动编辑器。

## 两种版本各管什么

- 工作区的 `revision` 提醒客户端重新读取。修改其他图纸也会让它递增。
- 单张图的 `baseVersion` 标识实际读到的文件内容，创建时使用 `missing`。版本过期返回 409。此时保留本地画面并暂停自动保存。重新加载前，应先导出需要保留的未保存内容。

`lib/store/history.js` 记录插件写入前的旧版。侧栏的 `history.mjs` 按需获取选中版本，使用 `src/core/changes.mjs` 比较元素。统计不涵盖所有画布设置、层叠顺序或附件变化。恢复走同一写入流程，替换完整文档。历史不包含未保存的笔画，也无法回溯外部程序直接覆盖前的文件。

## 会话与图纸

`lib/host/prompt.js` 只在宿主内存里记录主动开启提示的会话 ID。DSH 每次组装提示词时，插件检查本次传入的会话 ID。缺失、未启用或已关闭时均返回空文本。没有用最近访问的会话或工作区目录代替会话 ID。会话开关只影响提示文字。

`src/core/diagram.mjs` 统一导入工具和侧栏菜单的整理逻辑。先按文字度量修正容器尺寸，再按目标所在方向分配箭头端点，最后同步相对坐标和绑定。菜单调用官方 `newElementWith`，将变动作为一次可撤销的编辑交给原有自动保存流程。

## 改动从哪里入手

| 需求 | 入口 | 首选测试 |
| --- | --- | --- |
| DSH 加载、卸载或工作区解析 | `index.js`、`lib/host/`、`lib/session.js` | `test/glue.test.mjs` |
| 调整现有五个工具 | `lib/tools.js` 适配 DSH，`lib/services/` 实现场景操作 | `test/glue.test.mjs` |
| 编辑器保存、切换、冲突 | `src/editor/controller.mjs` | `test/editor-scene.test.mjs` |
| 格式、命名、元素比较 | `src/core/`，保持与宿主和 React 无关 | `test/core.test.mjs` |
| 存储、锁、索引或历史 | `lib/store/` | `test/store.test.mjs`、`test/history.test.mjs` |
| 客户端装配和构建 | `src/bundle.mjs`、`scripts/build-client.mjs` | `test/client.test.mjs`、`npm run smoke:editor` |

## 验证

开发时依次运行 `npm run lint`、`npm run format:check`、`npm run build` 和 `npm run verify`。纯 Node 测试可在解压后的安装包中直接运行 `npm test`。React 集成检查使用 jsdom 和模拟的 SDK，需要开发依赖。

宿主验收使用独立的 DSH 配置目录和临时工作区。检查插件启用、右侧栏录入、对话预览、保存与切换、历史恢复、禁用后的资源清理。Web 宿主的接口检查无法代替桌面端的交互验收。
