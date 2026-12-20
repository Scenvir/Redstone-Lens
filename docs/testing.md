# 开发与验收

## 本地开发

零刻回归可单独运行 `node --test tests/zero-tick.test.mjs`。其中 15 方块样本检查同刻先开后关、两刻后亮灯和复位后的连线，另测细雪推拉、墙柱传播、导入初态、移动中的 TNT 点燃及收回时的实体推挤。测试使用自建电路。

使用 Node.js 24 和 npm。在项目根目录执行以下命令。

```powershell
npm ci
npm test
npm run test:vanilla
npm run build
```

生成的 `dist/Redstone-Lens.html` 可单独复制。开发依赖和构建工具只在编译与测试时使用。前端采用 TypeScript、React、Three.js 和 fflate。构建时将运行所需的代码、样式和第三方许可一起写入 HTML。

### 脚本接口与命令行

`node --test tests/api.test.mjs` 覆盖坐标、移动方块、快照分支、容器、实体投出与吸入、回放互通及命令行写保护。`npm run build` 用类型声明检查示例，并将模拟器及其依赖打包到 `dist/lens.mjs`。开发时用 `node tests/probe-demo.mjs` 生成样例，再运行 `npm run lens -- test-output/ProbeHandoff.lens --at 1,1,3 --history`。详见 [脚本接口](api.md)。

### 探针数据与测试

`node --test tests/probe.test.mjs` 覆盖同刻交接、导电转接、锁定与侧输入、活塞复查、时钟、长延迟和截断。构建后可用 `node tests/micro-browser.mjs` 验证事后加探针、两路分别追溯、续查、导出与窄屏操作。

`node tests/probe-demo.mjs` 生成 `test-output/ProbeHandoff.lens`。打开回放，选「波形 → 探针历史」，检查第 1 gt。探针 A 的供电从 1 路变成 2 路再回到 1 路，探针 B 的供电从 1 路降到 0 路再回到 1 路。两盏灯的刻末读数相同，只有 B 在第 5 gt 执行熄灭复查。

脚本可使用内部模块 `src/micro-replay.ts` 中的 `traceTick({ ...query, probeIndex })`，将返回的 `probe` 传给 `src/probe.ts` 的 `analyzeProbe`。历史重放按完整深度微时序编号。按来源的 `tick` 和 `order` 再调用 `traceTick({ ...query, deep: true, tick, causeOrder: order })`，此次请求不传 `probeIndex`。浏览器导出的 `lens-probe-1` JSON 含读数初值、按时间排序的事件、截断数和统计。事件的 `inputs` 缺失表示未采样，空数组表示检查时无有效输入。需要复现实验时另存完整的 `.lens` 和对应 HTML。

### 原版采样差分

`npm run test:vanilla` 分别以 Java 版 1.21.4、26.4 的规则运行 1,904 个固定种子电路，逐刻比较每版 229,752 组读数、计划刻队列及 84 组交接电路的刻内边沿。基准来自隔离原版服务端的既有采样，CI 离线读取 `tests/vanilla/observations.json.gz`。两版在这些采样点上的记录相同，按摘要去重保存。结果只覆盖这些电路和被观察的字段。

每版目前有 1,900 例完全吻合。四例宽屋顶下的阳光探测器从第 20 gt 起有已知偏差，详见 `tests/vanilla/check.mjs` 中的具体读数对。修好后可直接通过。新偏差会让命令失败，`test-output/vanilla.json` 记录每个失败电路最早出现偏差的游戏刻、坐标、预期与实际值。

维护采样时，可用 `node tests/vanilla/import.mjs <原版采样目录>` 导入每版的元数据 JSON、连线形状 `-links.tsv`、刻末状态及队列 `-trace.tsv`、边沿 `-micro.tsv`。导入前核对 `cases.mjs` 生成的电路摘要。只收录数值、连线、摘要及版本号。日常测试无需游戏文件。

### 自动构建与发布

每次推送到 `main` 都会运行单元测试、原版差分、构建、浏览器验收和离线 ZIP 检查。在 Actions → Build Redstone Lens → 对应运行 → Artifacts 中下载 `Redstone-Lens-<提交号>`（HTML、ZIP 和 SHA-256 清单）及 `reports-<提交号>`。开发包可能沿用上一版的版本号，按提交号区分。

发布时先同步更新 `package.json`、锁文件、指南中的版本号和示例文件名，再推送与版本一致的正式标签 `vX.Y.Z`。标签构建也需通过全部验收。只有发布任务有写权限，它下载同次构建产物，复核 SHA-256 后创建 GitHub Release。已有 Release 不会被覆盖。

### 浏览器测试

可选的浏览器测试需要 Playwright 对应的 Chromium。可设置 `CHROMIUM_PATH` 指向已安装的 Chromium 可执行文件，或先执行 `npx playwright-core install chromium`。

```powershell
npm run smoke
node tests/layers.mjs "本地客户端.jar" "可选投影.litematic"
node --experimental-strip-types tests/corpus.mjs "投影样本目录" "本地客户端.jar"
node tests/limits.mjs
node tests/playback.mjs "可选客户端.jar" "可选投影.litematic"
node tests/scope.mjs "可选客户端.jar"
node --experimental-strip-types tests/trace-corpus.mjs "投影样本目录"
node --experimental-strip-types tests/door.mjs "3x3活塞门2.0.litematic" "可选客户端.jar"
node tests/advanced.mjs "可选客户端.jar"
node tests/transport.mjs "可选客户端.jar"
node tests/depth.mjs "本地客户端.jar"
node tests/placement.mjs
node tests/junctions.mjs "可选客户端.jar"
node tests/chunk-map.mjs "可选的 6.7倍速三向轰炸机.litematic"
node tests/timeline.mjs
node --experimental-strip-types tests/recording.mjs
node --experimental-strip-types tests/editing.mjs "26.4客户端.jar" "1.21.4客户端.jar"
node --experimental-strip-types tests/selection.mjs "26.4客户端.jar" "1.21.4客户端.jar"
node tests/chest-perf.mjs "26.4客户端.jar" "可选旧版离线页面.html"
node tests/camera-perf.mjs "投影案例目录" "26.4客户端.jar"
node tests/flight.mjs "投影案例目录" "26.4客户端.jar"
node tests/creative.mjs "1.21.4客户端.jar" "26.4客户端.jar"
node tests/large-view.mjs "../lens_final_test" "26.4客户端.jar"
node tests/surfaces.mjs "本地客户端.jar" "可选旧版离线页面.html"
node tests/mesh-perf.mjs "26.4客户端.jar" "../lens_final_test"
node --experimental-strip-types tests/project.mjs
node --experimental-strip-types tests/export-corpus.mjs "../lens_final_test"
node --experimental-strip-types tests/flight-edit.mjs "可选客户端.jar" "可选投影案例目录"
node --experimental-strip-types tests/building.mjs "可选客户端.jar"
```

第一项测试内置示例、点选、库存、分层和导出。设置环境变量 `RECORD=1` 可增加 WebM 测试。第二项检查中键、图层、缓存、叠加包和掉落物，第三项逐个加载本地样本，核对界面计数和 WebGL 画面。第四项生成 49,152 个漏斗，检查异常输入、渲染超限和剖切恢复。浏览器测试使用的临时截图仅保存在被忽略的 `test-output/` 下。

第五项检查离线模拟线程、延时示例、脉冲、右键、暂停、重置、退出和移动端布局。可省略两个参数进行无资源测试，设置 `PROFILE=1` 可在最多 8 个输入源挂上探针，附加 5 秒计时。第六项检查波形、加速断点、连续单步、短脉冲、历史选择、CSV 内容和窗口适配。

第七项可直接用 Node.js 运行，支持一次传入多个样本目录。每份投影最多选取 8 个元件和 3 个输入源，分别逐刻及每批 10 gt 推进 200 gt，核对采样、方块状态、实体位置与速度、库存、运输计数和待执行事件数。逐刻核对每种物品在容器与掉落物中的总量，单独计算燃料消耗、桶的变化和烧炼配方。它检查两种运行方式的一致性，无法证明与游戏行为一致。

第八项使用 Cupperum29 的[公开活塞门样本](https://github.com/Piscescup/MC-Java-Schematics/blob/7da7d7d395dab97c6cbe46d751b81217dfe1170a/%E6%87%92%E5%BE%97%E5%88%86/3x3%E6%B4%BB%E5%A1%9E%E9%97%A82.0.litematic)，需另行下载。脚本核对文件哈希，交替触发两侧音符盒共 10 轮，检查门洞、方块复位、动作顺序和待执行事件。随后在浏览器里验证断点、画面复原与移动中重置。设置 `CORE_ONLY=1` 可只检查模拟逻辑。

第九项在 `test-output/` 生成原创的 `红石测试台.litematic`，通过正常导入流程检查零刻吐块、两级 BUD、投掷器计划刻、矿车与压力板断点、弹射物碰撞、调速和重置。测试投影可单独打开。

第十项生成 `物品运输测试台.litematic`。在 0 gt 打开 `1,3,1` 和 `1,1,4` 两个拉杆。第 4 gt 可在「实体」查看钻石，Y 上限切到 2 可以看清掉落物。第 6 gt 金锭一侧的灯亮起，在这一刻关闭 `2,1,0` 的拉杆。第 7 gt 钻石被吸入，第 15 gt 进入木桶，第 17 gt 第二盏灯亮起。

同一脚本还会生成 `黏性活塞回拉测试台.litematic`。在 0 gt 关闭 `0,1,4` 和 `0,1,10` 的拉杆。第 1 gt 活塞开始收回，第 2 gt 四盏灯都暗。第 3 gt 黑曜石一组的两盏灯都亮，13 个黏液块一组只有观察底座的灯亮。重置后用 `0,1,0` 的拉杆给金块一组分别发送 1、2、3 gt 脉冲，可对照吐块与拉回。

第十一项在俯视和两种斜视角下，对照显示与剖去海晶灯时的红石粉像素，覆盖点状、直线和模拟中的红石粉。还会生成 `test-output/depth-after/铁轨和冰道.litematic`，检查动力铁轨和水面，比较模拟启动前后的画面。Windows 下设置 `NATIVE_GL=1` 可尝试通过 Direct3D 11 使用本机显卡，以脚本实际打印的渲染设备为准。

第十二项检查世界原点、负坐标区块线、红石粉更新中心、改变落点后的活塞竞争、位置性扫描、重置和移动端布局。

第十三项检查道岔切换、区块运算设置、跨区漏斗计数、矿车暂停与恢复、重置和移动端布局。

第十四项检查区块占用、空区块统计、三维互选、镜头朝向、框选、涂抹、预设优先级、平移缩放和窄屏布局。传入对应的三向轰炸机投影后，还会检查第 19 gt 进入区块 (-1,1)、地图缩放保持不变以及重置后恢复初始范围。

第十五项检查波形回退、取消重放、断点、改写历史、区块方案、风险定位和旧版投掷物。可额外传入包含 `clock.litematic` 和 `MCIMG-11771.litematic` 的目录，复测矿车时钟和世吞，并在时钟投影中替换压力板、撤销和复测。

第十六项用离线浏览器导出和重新导入 `.lens`，覆盖内置示例、刷新页面、恢复断点与光标、继续未来输入、取消和损坏文件。测试生成 `test-output/timing-2gt.lens`。传入与第十五项相同的可选目录后，还会验证两个实际投影并生成 `test-output/clock-15gt.lens`。

第十七项检查方块选取、状态修改、容器写入、撤销、快捷键、窄屏布局以及编辑副本和模拟记录的重开。传入本机客户端 JAR 时还会检查快捷栏纹理路径，逐像素核对矿车、盔甲架、船和竹筏的图集，并在静态和模拟画面中检查矿车外壁明暗。可以省略 JAR 跳过材质检查。

第十八项检查选区拾取、覆盖保护、旋转镜像、容器库存、撤销重做、保存重开、移动端布局和单箱双箱渲染。两个 JAR 均可省略。第十九项在 32×32 单箱阵列上转动镜头，传入旧版页面后可比较前后差异。第二十项使用第十五项的两个真实案例，在独立页面比较透视、渲染分组和显示距离。

第二十一项在离线页面上验证自由漫游、镜头恢复、准星选择与操作、指针锁定与拖动、性能统计、窄屏和编辑时切换视角。传入案例目录后会对比世吞在同一机位的两档视距，并检查 32 格视距下触发远端拉杆后第 42 gt 的实体数量。

第二十二项检查物品分类、收藏、最近使用、库存写入、撤销和窄屏布局，两个 JAR 参数可省略。第二十三项需要本机样本目录中的小型珍珠炮与 320、360、840、960FTL 四份完整原件，验证大型投影的只读提示、实际绘制和切回小投影后恢复编辑与模拟。可以省略 JAR 只测简化模型。

第二十四项对照树叶接触面、脚手架踏板在三个漫游距离下的画面、玻璃透明度、点击穿透和局部刷新。第二十五项用 320FTL、960FTL 和 TOAS 统计网格数组容量，另用 384 盏灯的测试台测量单灯刷新。详见[渲染验证](rendering-study.md)。

第二十六项从空白网格放置石头、铁轨、漏斗矿车和盔甲架，验证坐标、库存、速度、撤销、窄屏和文件重开。生成的 `test-output/blank.litematic` 和 `test-output/project.litematic` 可用 `tests/ReadSchematic.java` 配合本地 26.4 客户端及 Litematica 的类路径独立检查。第二十七项在内存中修改每份可编辑投影的一格，逐项比对导出后的部件、库存、NBT 字段类型、区域和待执行刻，并检查未修改的原件可以按原字节导出。

第二十八项从空白网格开始漫游编辑，核对落点、朝向、手动覆盖、鼠标锁定、物品栏、撤销、选区、实体、剖切、窄屏和两种文件的重开。传入 JAR 会延迟贴图解码并连续放置两块石头，检查贴图去重和机位保持。传入与第十五项相同的案例目录后，还会在矿车时钟和世吞中移除并撤销一个方块。

第二十九项检查立体视角预览、右键调档、跳过交互、支撑检查、连续放置、直线铺设、库存保护和局部重绘。

**侦测器对照投影**　第六项还会生成 `test-output/侦测器周期对照.litematic`。导入后开始模拟，在「波形」依次加上 `1,3,0`、`2,3,0`、`1,3,3`、`2,2,3`。暂停在 0 gt 时，仅在第一组的 `1,3,0` 点一次「触发」，再打开第二组的拉杆 `3,1,3`。推进 24 gt 可同时看到第一组的 6 gt 周期和第二组的 4 gt 周期。

### 本机大型投影与资源包回归

以下测试使用独立的本地素材，仓库不附带游戏资源、投影或回放。模拟测试依次运行，结果位于 `test-output`。第一项针对 20 份原件和 12 份分段副本的固定样本集，第二项检查浏览器单步和 200 gt 重放。第三项用 MIS006、MIS010 的样例箱分别生成单盒 2400 gt 和连续进料 30000 gt 回放，核对接收和放置的盒内数据、库存总量和界面运输计数。整批分箱要另与原版比较。第四项使用本机游戏资源索引对应的程序员美术包，可在路径后列出要测试的版本目录名。

```powershell
node tests/final-machines.mjs "..\lens_final_test"
node tests/final-browser.mjs "..\lens_final_test" "本地客户端.jar"
node tests/final-boxes.mjs "..\lens_final_test" "本地客户端.jar"
node tests/resource-packs.mjs "本机 .minecraft 目录"
node tests/crafter.mjs
node tests/large-view.mjs "..\lens_final_test" "本地客户端.jar"
foreach ($sample in '320FTL','360FTL','840FTL','960FTL','edge') {
  node tests/large-simulation.mjs $sample "..\lens_final_test"
}
```

`large-view.mjs` 检查四份整机的漫游、剖切及编辑限制，另生成恰好含 20 万个部件的投影，测试最后一个按钮、记录保存、重开、单步和重置。`large-simulation.mjs` 分进程测量首次复制和连续 200 gt 的开销。进程内存包含 Node 与模拟数据，浏览器和显存开销需要另计。`node tests/dispensing.mjs` 生成破盒、卸车和双路筛选的小型回放并验证时间跳转。

### 离线验收与稳定性复查

构建完成后，`npm run accept` 运行 17 组浏览器测试。可用 `npm run accept -- "本地客户端.jar" "..\Lens-Tests\Trio"` 加入本地材质、时钟和世吞。运行和打包共用 `tests/acceptance-suite.mjs` 中的测试清单。运行 `npm run package:release` 生成 ZIP 和 SHA-256 清单，并让断网浏览器打开包内实际页面、分区练习和六份回放。打包验收还会在解压目录运行示例和命令行，用脚本读取六份回放，另存一个分支，再核对浏览器的两路探针读数。

有本机测试集时，可以在项目目录运行下面的补充检查。测试需要 `../lens_final_test` 及 `../Lens-Tests/Trio/clock.litematic`。分区循环使用 320FTL-BED 原件。设置 `CHROMIUM_PATH` 可更换浏览器，设置 `SOFTWARE=1` 会用 SwiftShader。日志中的堆内存仅指回收后的页面主线程。

```powershell
$env:LENS_EDIT = '1'
$env:LENS_REGIONS = '1'
node tests/stability.mjs "本地客户端.jar" 10
node tests/recording-corpus.mjs
node tests/final-furnaces.mjs
node tests/final-browser.mjs "..\lens_final_test" "本地客户端.jar" --furnaces --local-replays
```

`recording-corpus.mjs` 在内存中读回并重写历史回放，保留原件。熔炉组浏览器检查另需上文的 `final-machines.mjs` 结果。做纯显示改动时可运行 `node tests/compare-results.mjs 1.0.0-rc.7`，与指定基准版的引擎结果、浏览器检查、熔炉组回放逐项比较。请先完成两种 `final-browser.mjs` 检查。基准文件位于 `test-output`，包括 `Redstone-Lens-版本号.html`、`final-machines-版本号.json`、`final-browser-版本号.json` 和 `final-furnace-browser-版本号.json`。对照时去掉耗时与回放名中的版本号，保留输入、统计和提示。

### 分区和实体回归

`node tests/region-demo.mjs` 生成分区练习投影并验证两种库存选择和跨分区红石灯。构建后运行 `node tests/regions.mjs` 检查分区界面、窄屏、撤销与保存，也可以传入 320FTL-BED 原件路径做额外验证。`node tests/region-machines.mjs` 在本机四台珍珠炮上核对分区合并、平移、旋转、镜像的两种文件导出及 200 gt 逐刻变化。测试数据保存在本机，分发包仅含自制样例。

### 大型编辑回归

使用本机测试数据时，`node tests/area-machines.mjs` 核对 6 份大型投影的选区操作、重叠保护和两种导出格式。运行 `npm run build` 后，用 `node tests/edit-capacity.mjs <客户端JAR路径>` 在浏览器里测量单格响应、整组变换、撤销和文件重开。这两项测试均从相邻的 `lens_final_test` 读取本地样本。`node tests/edit-history-large.mjs` 使用生成的 20 万部件投影，依次检查 512 次编辑、撤销、重做，再提交一次组合变换并重开文件。结果写到 `test-output`。
