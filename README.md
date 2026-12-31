# dsh-excalidraw

**简体中文** · [English](README.en.md) · [下载发行版](https://github.com/ChengqianHuang/dsh-excalidraw/releases/latest) · [反馈问题](https://github.com/ChengqianHuang/dsh-excalidraw/issues)

在 **DSH 右侧栏**用 Excalidraw 画图，在对话里预览，随代码一起保存可编辑的 `.excalidraw` 文件。你可以直接动手画，也可以让 DSH 智能体读取已保存的画布，和你一起检查设计。本地绘图、导入、导出和历史恢复都无需 Excalidraw+ 账号。

## 安装

需要 Node.js 22.19 或更高版本，DSH 版本范围为 `>=0.2.1-rc.1 <0.4.0`。以下命令适用于桌面版，使用 Web 配置时把 `desktop` 换成 `web`。

**从 v1.1.2 或更早版本升级**时，请先等画布保存完成，记下自定义场景目录等设置，关闭 DSH。若当前配置中已安装 `dsh-excalidraw-plus`，先运行下面的命令移除旧包。两个包共用插件 ID，请勿同时启用。画布和历史仍保存在工作区，默认目录为 `.dsh/excalidraw/`。安装后如有自定义目录，请重新确认路径。

```sh
dsh plugin --profile desktop remove dsh-excalidraw-plus
```

任选一种方式安装。新包名为 `@chengqianhuang/dsh-excalidraw`，npm 上的旧包名由上游维护。

**从本地安装包安装**。在下载目录中运行以下命令，按实际文件名调整版本号。

```sh
dsh plugin --profile desktop add ./chengqianhuang-dsh-excalidraw-1.2.0.tgz
```

**从 npm 安装**。当 [npm 注册表](https://registry.npmjs.org/@chengqianhuang%2Fdsh-excalidraw) 已列出该版本时，可直接指定版本安装。

```sh
dsh plugin --profile desktop add "@chengqianhuang/dsh-excalidraw@1.2.0"
```

**从 GitHub 安装当前开发版**。该命令跟随 `main` 分支。

```sh
dsh plugin --profile desktop add "github:ChengqianHuang/dsh-excalidraw#main"
```

安装完成后，重启 DSH，打开工作区中的对话，点击右侧栏的 **Excalidraw**。对话内的图纸预览是只读的，编辑请到右侧栏。找不到入口时，检查当前配置的 **设置 → 插件 → Excalidraw 设计图** 是否已启用。

**预览大图时**，双击元素可放大查看，双击空白处可回到全图。点击右下角的缩放百分比可回到 100%。

> 使用 [v1.0.0](https://github.com/ChengqianHuang/dsh-excalidraw/releases/tag/v1.0.0) 时，画布提示开关是全局的。按对话设置提示和整理文字框与箭头是该版本之后新增的功能。

## 试画一张订单图

![订单服务分别连接库存服务、订单数据库和日志服务，三条箭头从同一侧的不同位置出发](docs/examples/orders.zh.svg)

[可编辑的示例文件](docs/examples/orders.zh.excalidraw) · [查看导出的 SVG](docs/examples/orders.zh.svg)

1. 在 GitHub 打开示例文件，点击 **Download raw file**，保存到当前工作区根目录，命名为 `orders.excalidraw`。
2. 在 DSH 对话里发送下面的请求。若已有 `orders` 画布，请换一个 `slug`，避免覆盖原图。

   > 请用 `excalidraw_import` 导入工作区里的 `orders.excalidraw`，将 `slug` 设为 `orders`。

3. 在右侧栏选中 `orders`，给订单服务补一行「失败重试」。等 **保存中…** 消失后，在对话中提问。

   > 用 `excalidraw_current` 读取 `orders`。如果订单已经写入数据库，但记录日志失败，重试时怎样避免重复创建订单？

想从空白画布开始，点击 **新建**，输入名称，再点 **创建**。默认情况下，插件将上例的画布自动保存为 `.dsh/excalidraw/orders.excalidraw`，下载的原文件保持不变。

## 在对话中使用画布

**DSH可读** 默认关闭。开启后，插件会提示当前对话的智能体在回答画布问题前调用读图工具。提示本身不含图纸内容。切换到另一个对话时，它有自己的开关。切回原对话会保留状态，重启宿主或重新加载插件后需重新开启。

关闭后，DSH 下次组装提示词时会移除这段说明，已有对话记录仍会保留。**开关只管提示，不限制访问权限。** 五个工具仍可调用，同一工作区的对话共享图纸文件。

| 工具 | 用途 |
| --- | --- |
| `excalidraw_current` | 读取已保存画布的摘要，最多列出 80 个元素。未指定 `slug` 且编辑器未报告当前图纸时，会返回最近保存的图纸并标记 `active: false`。 |
| `excalidraw_import` | 导入工作区内的 `.excalidraw` 或 `.json` 文件，也可传入完整场景。同名标识会替换整张图。 |
| `excalidraw_open` | 请求侧栏打开图纸。若未自动切换，请手动打开 Excalidraw 并选择图纸。 |
| `excalidraw_export` | 将指定图纸导出为 SVG。省略 `slug` 时导出最近保存的图纸，可能与当前画布不同。需要 PNG 时，在预览工具栏点击 **PNG**。 |
| `excalidraw_refresh` | 用场景 ID 从 Excalidraw+ 拉取图纸。只有远程刷新需要[配置凭据](TUTORIAL.md)。 |

## 整理文字框与箭头

打开画布左上角菜单，选择 **整理文字框与箭头**。插件会按当前字体测量绑定文字，扩展过小的未旋转矩形、菱形和椭圆，把同侧的箭头端点分开。可以用 Excalidraw 的撤销操作退回这次整理。普通折线保留手工拐点，其他节点不会自动让位，跨泳道长线仍需手动避障。

整理时，框内绑定文字未指定字号则用 **24px**，小于 20px 的调至 **20px**，其他字号保留。插件会为文字四周预留 12px 空间，按新尺寸调整框和箭头。独立标题和箭头说明保留原字号。手绘或打开已有图纸时不会自动整理。

通过 `excalidraw_import` 导入时，内联 `scene` 默认整理，文件 `path` 默认保留原图。可用 `optimize: true` 或 `optimize: false` 覆盖默认行为。生成图纸时，给每个元素唯一 ID，用 `containerId` 绑定文字，用 `startBinding.elementId` 和 `endBinding.elementId` 绑定箭头两端。

## 保存冲突与历史恢复

- **遇到保存冲突**时，编辑器暂停写入。先把想保留的本地修改另存为文件，再点击 **载入新版本**。重新载入会丢弃未保存的修改。
- **恢复旧版**时，先切到目标画布，在 **历史** 中查看各版本增删和修改的元素数量。点击 **恢复此版** 会替换整张图，包括图片和画布设置。已删除的图纸也能从历史列表中找回。
- **提交到 Git 前**，建议将 `.dsh/excalidraw/.history/` 加入工作区的 `.gitignore`。插件在覆盖或删除前保存旧版，副本可能包含敏感内容。每个工作区共保留最近 30 份，总量目标为 64 MiB，至少保留最新一份。外部程序直接改写文件不会触发备份。

## 更多资料

可在 **设置 → 插件 → Excalidraw 设计图** 调整场景目录和刷新间隔。

[使用教程（英文）](TUTORIAL.md) · [接口约定（英文）](docs/CONTRACT.md) · [架构说明](docs/ARCHITECTURE.md) · [贡献指南](CONTRIBUTING.md)

## 版权声明

Copyright (c) 2026 dsh-excalidraw contributors

本项目的代码来自原仓库 [DinyDiny/dsh-excalidraw](https://github.com/DinyDiny/dsh-excalidraw)，现由本仓库独立维护，沿用 [MIT 许可证](LICENSE)。复制或分发本软件的全部或重要部分时，请保留原版权声明和许可声明。

感谢 [tokenaissance/dsh-excalidraw](https://github.com/tokenaissance/dsh-excalidraw) 提供早期的 DSH 插件实现，以及 [Excalidraw](https://github.com/excalidraw/excalidraw) 提供绘图编辑器。随附字体的许可条款见 [第三方声明](THIRD_PARTY_NOTICES.md)。
