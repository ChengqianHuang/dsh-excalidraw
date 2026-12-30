# dsh-excalidraw

在 DSH 右侧栏用 Excalidraw 画图，在同一个对话里让智能体读图。画布会自动保存到当前工作区，你可以随代码一起提交图纸，也可以导出图片放进文档。

## 安装

需要 Node.js 22.19 或更高版本，以及符合 `>=0.2.1-rc.1 <0.4.0` 的 DSH。使用桌面配置时，运行以下命令安装本仓库的版本。

```sh
dsh plugin --profile desktop add "github:ChengqianHuang/dsh-excalidraw"
```

重启 DSH，在右侧栏打开 **Excalidraw**。本地绘图、导入和导出都无需 Excalidraw+ 账号。

## 画一张订单流程图

1. 点击 **新建**，输入场景名称 `orders`，然后点击 **创建**。
2. 画三个方框，分别写上「订单服务」「消息队列」「库存服务」，再用箭头依次连接。
3. 等工具栏的 **保存中** 提示消失，回到对话里提问。

> 请用 `excalidraw_current` 读取当前画布，按消息流向解释订单如何到达库存服务。如果消息重复投递，哪个环节需要做幂等处理？

你可以继续修改这张图，例如在消息队列旁补上重试路径，再让智能体检查哪些失败情况还没有处理。

## 管理图纸

每张画布对应一个场景。默认目录是工作区下的 `.dsh/excalidraw/`。上例中的 `orders.excalidraw` 是可继续编辑的源文件，导出的 `orders.svg` 适合嵌入文档。

| 想做的事 | 可以对智能体说 |
| --- | --- |
| 导入已有图纸 | 用 `excalidraw_import` 导入工作区里的 `docs/checkout.excalidraw`。 |
| 切换画布 | 用 `excalidraw_open` 打开 `orders`。 |
| 导出 SVG | 用 `excalidraw_export` 导出 `orders`，告诉我文件路径。 |
| 从 Excalidraw+ 更新 | 用 `excalidraw_refresh` 拉取我提供的场景链接。 |

工作区里有多张图时，导出请指定场景标识（`slug`）。省略它会导出最新保存的图，可能与当前画布不同。需要 PNG 时，在界面工具栏点击 **PNG**。

### 找回旧版本

在右侧栏点 **历史**，选择时间和图纸，查看新增、变更和删除的元素数量。点 **恢复此版** 会替换整张画布，包括图片和画布设置。若要恢复其他现存画布，请先切换到它。已删除的图纸也能从历史列表中找回。

插件在覆盖或删除前把旧版本存入工作区的 `.dsh/excalidraw/.history/`。同一工作区共保留最近 30 份，总量目标为 64 MiB，至少保留最新一份。删除图纸后本地副本仍可能包含敏感内容。建议将该目录加入工作区的 `.gitignore`。需要彻底清理时，先关闭插件并确认无需恢复，再清理该目录。外部程序直接改写文件不会触发版本备份。

## 设置与开发

在 **设置 → 插件 → Excalidraw 设计图** 中可调整场景目录和刷新间隔。工具栏的 **DSH可读** 默认关闭。这个开关控制插件是否在系统提示词中介绍画布，关闭时仍可明确要求智能体调用读图工具。

- [使用教程](TUTORIAL.md) 介绍本地导入、Excalidraw+ 凭据配置和导出流程。
- [接口文档](docs/CONTRACT.md) 说明场景存储格式、配置项和接口约定。
- [架构说明](docs/ARCHITECTURE.md) 介绍 DSH 宿主、编辑器和预览如何共用工作区数据。
- [贡献指南](CONTRIBUTING.md) 介绍开发流程。在仓库根目录运行 `npm test` 可执行测试。

## 版权声明

Copyright (c) 2026 dsh-excalidraw contributors

本项目的代码来自原仓库 [DinyDiny/dsh-excalidraw](https://github.com/DinyDiny/dsh-excalidraw)，现由本仓库独立维护，沿用 [MIT 许可证](LICENSE)。复制或分发本软件的全部或重要部分时，请保留原版权声明和许可声明。

感谢 [tokenaissance/dsh-excalidraw](https://github.com/tokenaissance/dsh-excalidraw) 提供早期的 DSH 插件实现，以及 [Excalidraw](https://github.com/excalidraw/excalidraw) 提供绘图编辑器。随附字体的许可条款见 [第三方声明](THIRD_PARTY_NOTICES.md)。
