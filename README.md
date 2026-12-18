# Redstone Lens

**在浏览器里离线查看 Java 版 Minecraft 的 `.litematic` 投影。** 旋转到机器背面，剖开一层，点一下投掷器就能看到每个槽位的物品。文件在本机处理，无需账号、服务器或 Minecraft 进程。

[下载独立 HTML](https://github.com/Scenvir/Redstone-Lens/releases/latest/download/Redstone-Lens.html) · [发行记录](https://github.com/Scenvir/Redstone-Lens/releases) · [MIT 许可证](LICENSE)

![内置示例的离线预览](docs/preview.png)

## 第一次打开

1. 下载 `Redstone-Lens.html`，用支持 WebGL 2 的新版 Chrome 或 Edge 打开。先用内置的四路分拣台熟悉操作。它只用来展示界面。
2. 点「打开投影」或把 `.litematic` 拖进窗口。左键旋转，右键平移，滚轮缩放。点左侧最上方按钮恢复全景。
3. 默认使用简化模型。如需原版方块外观，点「加载材质」，选择你自己的 Java 版客户端 JAR。常见位置是 `.minecraft/versions/<版本>/<版本>.jar`。选取含原版资源的客户端文件，也可使用含完整原版方块模型的 ZIP。只读取资源，不执行 JAR。关闭页面后需要重新选择。
4. 点方块看状态和坐标。点右侧容器定位可直接移动镜头。开启「容器透视」淡化周围结构，按物品名、ID 或坐标检索。点击槽位查看从 0 开始的编号。

## 检查与导出

| 入口 | 功能 |
| --- | --- |
| 检查 | 查看中继器档位、比较器模式、告示牌两面文字、方块状态与 NBT 摘要 |
| 材料 | 分别统计方块 ID 与容器直接库存。点击条目定位一个实例 |
| 实体 | 定位盔甲架、矿车、船、掉落物、物品展示框等，查看实体数据 |
| 对比 | 再选一份投影，按投影原点比对。绿色表示新增，红色表示移除，橙色表示状态或方块数据变化 |
| 视图工具 | Y 轴范围、四种视角、区块网格、容器透视、实体及其范围示意 |
| 导出 | 当前视角的透明 PNG、旋转 WebM、含方块及库存两类计数的 UTF-8 CSV |

旋转视频使用浏览器的 MediaRecorder。录制期间请保持标签页可见。PNG 采用当前镜头，视频围绕模型中心旋转。网格及透视标签会随视图一起导出。

## 数据与限制

- 支持 gzip 和未压缩的 Java 大端 NBT，按区域读取连续位打包的方块调色板。处理负选区尺寸、多区域及跨 64 位边界的索引。多区域重叠处的材料按各区域累加，对比以投影局部坐标为键。对比不自动对齐旋转、镜像、平移或实体。
- 区块线假设投影原点对齐世界区块。坐标为投影局部坐标。简化模型、实体姿态、碰撞范围、光照和流体外观仅供参考。未适配的实体显示为标记。材质模式主要读取原版 blockstates、模型和纹理，动画取首帧。部分特殊方块仍用简化模型。页面不模拟红石时序。
- 投影中没有保存的容器数据不能恢复。视图最多绘制 120 个文字标签，侧栏每个筛选结果最多显示 300 项。材料表保留隐形光源数量，渲染和差异视图忽略隐形光源。材料计数包含流体、门等多格结构的各部分，不能直接当作生存采购清单。
- 为控制内存，投影解压前后各限 64 MiB，选区总计限 1600 万格，可见候选方块与实体合计限 8 万，单次绘制限 39 万个面。过大的模型建议拆分。仅打开可信文件。
- 不包含 Minecraft 的游戏文件、材质、真实用户投影或遥测服务。页面的内容安全策略默认禁止网络连接。仅导出用户主动选择的结果。

## 本地开发

使用 Node.js 24 和 npm。在项目根目录执行以下命令。

```powershell
npm ci
npm test
npm run build
```

生成的 `dist/Redstone-Lens.html` 可单独复制。开发依赖和构建工具只在编译与测试时使用。前端采用 TypeScript、React、Three.js 和 fflate。构建时将运行所需的代码、样式和第三方许可一起写入 HTML。

可选的浏览器测试需要 Playwright 对应的 Chromium。可设置 `CHROMIUM_PATH` 指向已安装的 Chromium 可执行文件，或先执行 `npx playwright-core install chromium`。

```powershell
npm run smoke
node --experimental-strip-types tests/corpus.mjs "投影样本目录" "本地客户端.jar"
```

第一项测试内置示例、点选、库存、分层和导出。设置环境变量 `RECORD=1` 可增加 WebM 测试。第二项逐个加载本地样本并核对界面计数。浏览器测试使用的临时截图仅保存在被忽略的 `test-output/` 下。

## 许可

代码采用 [MIT](LICENSE)。Minecraft 是 Mojang Studios 的商标。本项目为独立的社区工具，与 Mojang 和 Microsoft 无隶属或认可关系。
