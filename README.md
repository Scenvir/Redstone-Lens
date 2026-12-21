# Redstone Lens

在浏览器里离线查看、编辑和模拟 Minecraft Java 版的 `.litematic` 投影。可以剖开机器查库存，在漫游视角搭建电路，或逐刻追踪一次活塞动作。

[下载独立 HTML](https://github.com/Scenvir/Redstone-Lens/releases/latest/download/Redstone-Lens.html) · [下载 v1.2.0 完整包](https://github.com/Scenvir/Redstone-Lens/releases/download/v1.2.0/Redstone-Lens-1.2.0.zip) · [使用指南](docs/guide.md) · [脚本接口](docs/api.md) · [发行记录](https://github.com/Scenvir/Redstone-Lens/releases)

**推荐第一次使用时下载 ZIP。** 解压后打开 `Redstone-Lens.html`，把同目录的 `Regions-1.2.0.litematic` 拖入页面。在「图层 → 投影分区」依次突出显示两座平台，沿红石线找到另一端的灯。想直接看微时序，可以打开 `MicroTiming-1.2.0.lens`，在「波形 → 微时序」选第 3 游戏刻。

**v1.2.0 新练习**　打开 `Distance.lens`，逐刻观察原木靠近时树叶的距离和脚手架底板变化。打开 `Pearl-Cannon.lens`，点两次「下一个事件」，依次检查爆炸冲击和珍珠落点。用「模拟可信度」检查初态、开关和版本差异，再到「运行摘要」查本次实际触发的异常。

**试用 main 的新功能**　打开 [自动构建](https://github.com/Scenvir/Redstone-Lens/actions/workflows/release.yml)，登录 GitHub 后从成功运行的 Artifacts 下载 `Redstone-Lens-<提交号>`。解压后可直接打开 HTML。进入「波形 → 微时序」，勾选「深度追踪」，点选事件后用「追溯触发」查看上游。正式版仍从上方发行记录下载。

![内置分拣台的检查视图](docs/preview.png)

## 第一次打开

1. 下载 `Redstone-Lens.html`，用支持 WebGL 2 的新版 Chrome 或 Edge 打开。先用内置的四路分拣台熟悉操作。它只用来展示界面。
2. 从零开始可点「新建 → 创建并编辑」。已有文件可点「打开投影」或把 `.litematic` 拖进窗口。左键拖动旋转，按住鼠标中键拖动平移，滚轮缩放。双击聚焦，Esc 取消选择。左侧的四角按钮恢复全景。
3. 默认使用简化模型。如需原版方块外观，点「加载材质 → 导入 JAR 或完整包」，选择你自己的 Java 版客户端 JAR。常见位置是 `.minecraft/versions/<版本>/<版本>.jar`。选取含原版资源的客户端文件，也可使用含完整原版方块模型的 ZIP。只读取资源，不执行 JAR。勾选「记住接下来导入的材质」可在同一浏览器重开时恢复，也可在导入后点「记住当前材质」。
4. 点方块看状态和坐标。点右侧容器定位可直接移动镜头。开启「容器透视」淡化周围结构，按物品名、ID 或坐标检索。点击槽位查看从 0 开始的编号。

## 常用操作

| 目的 | 操作 |
| --- | --- |
| 找到某个方块或容器 | 在「检查」中搜索 ID、名称或坐标。打开「图层」可剖切、显示分区边框或调整玻璃透明度 |
| 从内部看机器 | 按 F 切换漫游，WASD 移动，空格上升，Shift 下降。按 Esc 释放鼠标 |
| 编辑投影 | 按 E 打开物品栏，右键操作元件，Shift + 右键贴面放置。P 切换放置预览，Ctrl + Z 撤销 |
| 移动一段电路 | 在「编辑 → 选区编辑」指定角点和落点，移动、镜像和旋转可合成一步。实体默认随选区变换 |
| 追查时序 | 进入模拟，切换输入并单步。为元件添加探针，在波形中设断点，按坐标或阶段查看刻内事件 |
| 保存进度 | Ctrl + S 下载 `.lens` 编辑副本或模拟回放。按 F1 查看快捷键与可选的本机草稿。回到游戏使用「导出投影 .litematic」 |

## 在同一台机器上重复实验

打开 ZIP 内的 `ProbeHandoff.lens`，在「波形 → 探针历史」比较两盏灯。两盏灯看起来一直亮着，只有 B 在第 1 gt 短暂失去全部供电。选择断电那一行，可以追到关掉的拉杆。

也可以在解压目录用 Node.js 24 运行同一份实验，无需安装依赖。

```powershell
node .\example.mjs
node .\lens-cli.mjs .\ProbeHandoff.lens --at 1,1,3 --csv
```

[脚本接口和命令行](docs/api.md)支持打开投影与回放、操作元件、观察实体和计划刻、从快照重复测试、追踪触发路径，以及把结果另存为能在浏览器打开的 `.lens`。

## 文件与版本

投影、材质和模拟均在本机处理。页面可以离线使用，无需安装 Java 或运行游戏。程序包只附自制练习和回放，游戏资源由使用者自行提供。分享前请检查容器、实体、告示牌及其他附带数据。

从 **v1.0.0** 起，后续正式版将向后兼容正式版保存的 `.lens` 文件。回放保存初态和操作，载入时按当前规则重新计算。需要精确复现时请保留当时的 HTML。早期开发版和 RC 文件不在兼容承诺内，建议在正式版中打开、检查并另存。

## 模拟范围

预览、编辑和模拟最多支持 20 万个非空气方块与实体，单次绘制上限为 160 万个面。投影中过大的结构可用剖切查看。模拟在独立副本上运行，导出投影保留模拟开始前的状态。大型选区的旋转、重放和导出可能需要几秒。

基础规则参考 Java 26.4，可选择部分旧版投掷物规则。区块运算范围可手动设置。可开启主世界水流与熔岩、TNT 爆炸冲击和地形破坏。原存档的计划刻和加载历史无法完整还原，复杂掉落和碰撞仍有近似，尚未模拟跨维度运输和珍珠传送。朝向与坐标也可能改变红石时序。使用复杂机器前，请在目标游戏版本中复核。

## 文档

- [使用指南与示例回放](docs/guide.md)
- [JavaScript、TypeScript 与命令行](docs/api.md)
- [模拟与检查参考](docs/reference.md)
- [整机性能与双版本原版对照](docs/performance.md)
- [构建、测试和打包](docs/testing.md)
- [未来展望](docs/roadmap.md)
- [早期开发记录](docs/history.md) · [相机测试](docs/camera-study.md) · [渲染测试](docs/rendering-study.md)

## 许可

代码采用 [MIT](LICENSE)。Minecraft 是 Mojang Studios 的商标。本项目为独立社区工具，与 Mojang 和 Microsoft 无隶属或认可关系。
