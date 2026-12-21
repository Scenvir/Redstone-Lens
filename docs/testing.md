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

`node --test tests/door-scan.test.mjs` 用自建小门检查逻辑占位和停稳的区别、脉宽和保持时间、厚度方向、复位时库存变化、分支隔离及命令行导出。打包验收使用包内的 `DoorBench.litematic`，在离线浏览器中切换报告的成功与失败档位，再读取十轮连续触发的回放。

`node --test tests/probe.test.mjs` 覆盖同刻交接、导电转接、锁定与侧输入、活塞复查、时钟、长延迟和截断。构建后可用 `node tests/micro-browser.mjs` 验证事后加探针、两路分别追溯、续查、导出与窄屏操作。

`node tests/probe-demo.mjs` 生成 `test-output/ProbeHandoff.lens`。打开回放，选「波形 → 探针历史」，检查第 1 gt。探针 A 的供电从 1 路变成 2 路再回到 1 路，探针 B 的供电从 1 路降到 0 路再回到 1 路。两盏灯的刻末读数相同，只有 B 在第 5 gt 执行熄灭复查。

脚本可使用内部模块 `src/micro-replay.ts` 中的 `traceTick({ ...query, probeIndex })`，将返回的 `probe` 传给 `src/probe.ts` 的 `analyzeProbe`。历史重放按完整深度微时序编号。按来源的 `tick` 和 `order` 再调用 `traceTick({ ...query, deep: true, tick, causeOrder: order })`，此次请求不传 `probeIndex`。浏览器导出的 `lens-probe-1` JSON 含读数初值、按时间排序的事件、截断数和统计。事件的 `inputs` 缺失表示未采样，空数组表示检查时无有效输入。需要复现实验时另存完整的 `.lens` 和对应 HTML。

### 原版采样差分

`npm run test:vanilla` 分别以 Java 版 1.21.4、26.4 的规则运行 1,904 个固定种子电路，逐刻比较每版 229,752 组读数、计划刻队列及 84 组交接电路的刻内边沿。基准来自隔离原版服务端的既有采样，CI 离线读取 `tests/vanilla/observations.json.gz`。两版在这些采样点上的记录相同，按摘要去重保存。结果只覆盖这些电路和被观察的字段。

每版目前有 1,904 例完全吻合。宽屋顶下的阳光探测器与其他方块执行相同的严格比对。新偏差会让命令失败，`test-output/vanilla.json` 记录每个失败电路最早出现偏差的游戏刻、坐标、预期与实际值。

维护采样时，可用 `node tests/vanilla/import.mjs <原版采样目录>` 导入每版的元数据 JSON、连线形状 `-links.tsv`、刻末状态及队列 `-trace.tsv`、边沿 `-micro.tsv`。导入前核对 `cases.mjs` 生成的电路摘要。只收录数值、连线、摘要及版本号。日常测试无需游戏文件。

### 整机验证与性能

[性能对照](performance.md)汇总相同投影与输入在 Lens、Java 1.21.4 和 26.4 的耗时，列出各自的计时范围、预热方式及限制。双机生炸使用源码接口控制随机数，其他机器使用构建版。采集完成后运行 `node tests/production-report.mjs --check`，从原始计时样本核算全部 14 项中位耗时和倍率。

- [混凝土生产线](concrete-parity.md)检查 352 gt 方块图、下落实体位置和速度，另测含水方块接触面和高速斜穿水源。
- [刷石机](stone-parity.md)检查十六路连续推石、两台竖式生炸机的逐次爆炸及 14 条水道的版本差异。
- [地毯熔炉组](smelter-parity.md)核对复制、补料、各炉点火和产出。先运行未干预随机数的实验，再固定地毯初态和脱困随机数。

普通回归中，[空间查询](../tests/spatial.test.mjs)覆盖远距离负坐标、稀疏投影、跨界位移、矿车互撞顺序和实体编号复用。[熔岩掉落物](../tests/item-lava.test.mjs)读取两版[原版实验](../tests/vanilla-drops/Lava.java)的记录，分别验证默认耐火物品及 15 组运动和烧毁时刻。高速水平穿过单格熔岩时，旧版只检查终点，新版还检查运动路径。

生成十六路刷石机及两版混凝土回放后，运行 `node tests/production-browser.mjs`。离线 Chromium 从首批成品出现前一刻开始，核对下一个事件、回退、再次单步、末刻统计与方块 CSV，并逐张比对回退前后的画面。已有两台生炸机和 Liuyun 炉组回放时，可加 `--machines` 核对首次爆破、十次累计破坏、取消长重放、首件玻璃和回退库存。第三方投影及其回放仅在本机使用。

### TNT 双版本验证

[隔离世界实验](../tests/vanilla-blast/Experiment.java)在原版 Java 1.21.4 和 26.4 上各运行一次。旧版使用相应的类名映射及区块运算检查。两次的 `craters.tsv` 和 `relay.tsv` 一致，去重保存。轨迹按版本分别压缩。离线核验和性能测量可独立执行。

```powershell
node --experimental-strip-types --test --test-isolation=none tests/explosion.test.mjs tests/drops.test.mjs tests/gravity.test.mjs
node --experimental-strip-types tests/blast-bench.mjs
```

- 每版 4 条 TNT 轨迹，固定种子 1234567，逐刻比较 0–80 gt 的位置、速度、引信和最后爆心高度，浮点绝对误差容限为 1e-10。覆盖平地、从七格高处落下、横向撞墙、自由落体。
- 每版 10 个固定爆心样本，逐个比较破坏坐标集合和连锁 TNT 的位置、引信。另比较一次实际 TNT 起爆后 0–10 gt 的红石块位置是否为空、灯状态和缺口水位。灯在 +4 gt 熄灭，缺口在 +5 gt 进水。
- [掉落实验](../tests/vanilla-drops/Experiment.java)每版采样 17 种方块的横向水流、正面活塞、移除下方支撑三组结果。旧版将 `Blocks.CARPET.white()` 映射为 `Blocks.WHITE_CARPET`。Lens 用活塞移走下方支撑，分别比较目标方块和物品种类、数量。脚手架失去支撑涉及下落实体，暂不比较该项，每版共核对 50 项。固定爆心的 25 块泥土掉成 16 和 9 两堆。固定初速度的物品在空中飞行 16 gt，逐刻核对位置和速度，绝对误差容限 1e-10。自然生成的散落位置和初速度不作逐个比对。
- [重力与冲击实验](../tests/vanilla-gravity/Experiment.java)在 26.4 上将 `Blocks.WHITE_CONCRETE_POWDER` 替换为 `Blocks.CONCRETE_POWDER.white()`。每版 9 组下落实验以移除支撑为 0 gt，逐刻核对至 24 gt 的方块状态、实体高度、速度和掉落物。五格落差下，沙子在 +2 gt 开始下落，+18 gt 落在整块上。两版的竖直速度从 +2 gt 就有差异。
- 每版另有 11 组冲击实验，覆盖距离边界、水、玻璃、铁栏杆、台阶等。大炮分别在干地、水下和台阶遮挡下起爆。先只运行引爆的 TNT，再逐刻对照 0–10 gt 内另一颗 TNT 的引信、它和沙子的位置与速度，以及原有泥土物品是否消失。浮点绝对误差容限为 1e-10。
- 构建后运行 `node --experimental-strip-types tests/sand-cannon.mjs` 生成投影和回放，再运行 `node tests/gravity-browser.mjs` 和 `node tests/seed-browser.mjs`。覆盖 80 gt 水下冲击、95 gt 落地、108 gt 第二次爆炸、回退重放和 32 个种子的区域检查。
- 生成回放后，运行 `python tests/vanilla-gravity/sand.py` 用两版隔离服务器分别记录单、双水源布局，再运行 `node --experimental-strip-types tests/vanilla-gravity/sand.mjs`。[原版实验](../tests/vanilla-gravity/Sand.java)固定两次点燃的初速，爆破前恢复相同的随机序列。首爆在水下，第二次爆破前跳过首次爆炸的 1,352 个射线随机数。逐刻核对 1 至 108 gt 的炮膛液位、TNT 数量与引信、TNT 和下落沙子的位置与速度、目标格的沙子及末次破坏总数。每版分别对上 187 和 186 条实体记录，最大分量绝对误差小于 7.55 × 10⁻¹⁴。单水源将首颗 TNT 推至 X=4.51，第二次爆炸破坏 20 格。双水源时首颗 TNT 停在 X≈3.70，第二次爆炸破坏 25 格。未逐个比对掉落物。
- 构建后运行 `node --experimental-strip-types tests/drop-demo.mjs` 可生成并重开水道回收演示。用 `node tests/recording.mjs` 检查取消重置与回到开头后再次保存时是否保留全部输入。
- 性能脚本用间隔 14 格的独立泥土平台同时起爆 1、10、50、100 个 TNT，预热后只计爆炸当刻的 `step` 与 `frame`。包含掉落物生成，输出最大实体数和超额未生成的堆数。不含场景构造、浏览器绘制、后续实体移动和大规模红石连锁。另测水下单发起爆，半径 5 格的圆周上布置 0、10、100、500 个已点燃 TNT，东侧放一排下半砖。预热 8 次后取 25 次中位数，包括周围 TNT 的移动和遮挡计算。该测量不能预测所有机器的实时速度。

### 钟、树叶与脚手架

下列三个独立实验均在 Java 1.21.4 和 26.4 的隔离服务端取样，原始读数保存在 `tests/vanilla-pearl` 中各版本的 `bell.tsv`、`distance.tsv` 和 `sides.tsv`。执行 `npm test` 时对照 [bell.test.mjs](../tests/bell.test.mjs) 和 [distance.test.mjs](../tests/distance.test.mjs)。

- [钟](../tests/vanilla-pearl/Bell.java)两组电路共用输入时刻。钟受电后，侧面准连接活塞在 1 gt 伸出，侦测器在 2 gt 亮起。8 gt 断电后活塞在 9 gt 收回，侦测器在 10 gt 再次亮起。去掉钟后活塞保持收回。两组旁边的红石灯都没有亮起。
- [距离](../tests/vanilla-pearl/Distance.java)先等搭建产生的计划刻执行完，随后同时推动原木、打开顶半活板门，16 gt 关闭输入，逐刻比到 35 gt。七片持久树叶与带第二处支撑的自然树叶分别测试靠近和撤回。六层脚手架有侧撑时逐层改变距离，只有最下层出现底板。无侧撑时自下而上逐层脱落。第六层的侦测器在 8 gt 响应。若在放置当刻直接改变支撑，六层已经各自预约检查，可能同刻变化。
- [连接](../tests/vanilla-pearl/Sides.java)同时测试移动中玻璃板的断开和复连、移走通电侦测器后的红石粉、栅栏门引起的多层墙柱更新、两刻活板门脉冲与脚手架支撑、音符盒下的玻璃移走后的音色。

构建后运行 `node --experimental-strip-types tests/distance-demo.mjs` 生成六探针演示，再用 `node tests/distance-browser.mjs` 检查波形、事件回退和距离读数。

### 珍珠炮双版本验证

[玩家投掷实验](../tests/vanilla-pearl/Player.java)分别在 Java 1.21.4 和 26.4 的隔离世界运行。`*-throws.tsv` 每版记录 8 组投珠初态、3 种砂轮安装面沿 3 轴共 144 个碰撞读数和 9 组细雪接触前后数据。包含高速穿越、包围盒擦边、脱离细雪后水平或垂直推移。玩家的已知速度用 `setKnownMovement` 设置。脚本回归见 [player-throw.test.mjs](../tests/player-throw.test.mjs)。

本机 QQDT1794 入口实验另以原版玩家模型计算出手位置和速度，再交给无玩家关联的珍珠测量轨迹。两版各比较 128 组标准站位散布和 1184 组站位、角度与潜行样本，逐刻核对至命中或 15 gt，位置与速度绝对容差 1e−10。另核对命中标志、木压力板和四个活塞的伸缩。完整投影使用带投掷者的珍珠，错开 0 至 3 gt 投出，种子 0 的前 35 gt 位置、速度和压板读数均吻合。

**上层装填对照。** 保留相同投影原点 (0, 128, 0)、搭建顺序和散布种子 0，等待 60 gt 后，按原版玩家出手初态创建一颗无投掷者关联的珍珠。1.21.4 直接写区块节，26.4 使用 `UPDATE_SKIP_ALL_SIDEEFFECTS`。两版在 0–129 gt 的位置、速度、移除标记、木压力板和四个活塞读数都与 Lens 相符，最大分量误差约 2.38×10⁻¹³。命中刻使用 `pearl.incoming` 比较。珍珠在 62 和 71 gt 得到向上的速度 (0, 1, 0)，99 gt 高度约 34.5774，129 gt 落在 (35, 22, 40) 脚手架顶面。两版各核对 0–160 gt 的已采样位置，在原版非移动占位状态下共比较 12,245,680 次方块类型或属性，未发现差异。未核对移动占位块内部进度、库存和每个同刻更新。

**载入方式对照。** 两版均改用 `UPDATE_KNOWN_SHAPE` 后，局部监测区在预热时各出现 946 条方块状态变更，投珠后第 36 gt 进入另一条轨迹。两版在同一组内的读数相同。直接写区块节会跳过方块实体创建等逻辑。以上是恢复投影初态的实验，实际粘贴工具、原存档的计划刻和人工操作可能产生其他结果。上层装填实验未选择目标或点火。下文另测选址与发射，未模拟玩家传送。

构建后可在仓库目录运行 `node --experimental-strip-types tests/pearl-player.mjs "原始投影路径"`，生成停在 4 gt 的 `test-output/QQDT1794-Up.lens` 和停在 61 gt 的 `test-output/QQDT1794-Upper.lens`。两份回放均保留原投影字节并核对至 129 gt。运行下方的 `pearl-demo.mjs` 后，用 `node tests/pearl-browser.mjs --player` 检查动态珍珠、上层加速、事件前后跳转和命中。原件和本地回放不加入分发包。

#### QQDT1794 选址与整机试射

构建后可运行以下命令。脚本只读原投影，把临时布线和开口保存为可撤销的编辑批次，并验证回放内嵌的原件与输入逐字节相同。原件和整机回放只保存在本地。浏览器测试还需要下方的 `pearl-demo.mjs` 示例。

```powershell
node --experimental-strip-types tests/pearl-panel.mjs "原始投影路径" --scan
node tests/pearl-browser.mjs --panel
```

[回放测试](../tests/pearl-panel.mjs)按保留初态、原点 (0, 128, 0)、种子 0、启用实体与爆炸、关闭破坏掉落运行。原件在读出侦测器前留空，以下两种接线是为验证电路搭建的实验副本。未找到作者确认的接线和等待时间。脚本只调音和向上投珠，TNT 由机器自身点燃。

- **直接读出**　默认灯位 (36, 6, 34)。在相应 X 列的 (X, 14, 34) 放朝下的侦测器，上方放音符盒。0 gt 操作 (34, 3, 36) 读出，30 gt 从入口贴东南角站立向上投珠，34 gt 点燃，113 gt 起爆。
- **多地址读出**　沿 Z 铺设南北向激活铁轨，轨道下方按对应位置放朝下的侦测器，其余位置用玻璃支撑。三个灯层 Y=4、5、6 分别对应侦测器 Y=6、10、14。Panel 副本写入五个地址，0 gt 选 Z=29，30 gt 选 Y=4，60 gt 读出 X=51、61、62 三列，90 gt 投珠，94 gt 点燃，173 gt 起爆。
- **控制变量**　Java 1.21.4 和 26.4 按上层装填实验的方法恢复初态、预热 60 gt 并创建无投掷者关联的珍珠。对音符盒执行带邻居通知的音高变更。保留自然方块与实体运算顺序，在原版 TNT 创建回调中按创建次序用独立的 `java.util.Random(0)` 设置起跳方向，Y 初速为 0.2f。四组实测均无方块炸毁。Flight 额外保持飞行路径区块运算。没有恢复原世界的随机状态、加载票或玩家输入延迟。

| 本机回放后缀 | 选中的列 | 双版本对照结果 |
| --- | --- | --- |
| Panel | +1，A、B 均开 | 1 次冲击，X 正向、Z 负向，240 gt 仍在空中 |
| Single | +1 | 1 次冲击，X、Z 负向，180 gt 仍在空中 |
| Blocked | +10 和 +4 | 14 次冲击，114 gt 命中 (32, 30, 39) |
| Flight | 同上，移走 (32, 30, 39) 和 (32, 30, 38) 的红玻璃 | 14 次冲击，180 gt 水平位移 445.260 格，仍在空中 |

两版的 14 发实验都是先从 (7, 92, 79) 向东点燃 4 颗，再从 (62, 92, 77) 向西点燃 10 颗。四组逐刻比较创建顺序、TNT 数量和引信、TNT 和珍珠的位置与速度、命中标志。每版共比较 2,370 个 TNT 实体刻，TNT 最大分量误差低于 1×10⁻¹³，珍珠低于 8.34×10⁻¹¹。另检查原版记录的方块位置（跳过 `moving_piston`），每版共 59,625,357 次方块类型或属性读数，未发现差异。未逐一比较同刻内部事件。

**仅 Lens 扫描。** `--scan` 逐个检查 18 个面板灯位的活塞选择，读出后第 6–8 和 10–12 gt 只有被选中的活塞收回。分别接入 22 个数字列，点燃数与告示牌数值相同。按 A (X=62)、B (X=61) 排列时，00、01、10、11 分别选西、南、北、东。取 X=50–60 这一组的装药量为 L，X=63–65、67–74 为 R。下表是本组站位和对齐方式下的冲击后水平速度，每个分量乘以约 0.602595 格/gt。脚本核对 (L, R) 为 (1, 1)、(10, 4)、(4, 10) 时的四个方向。两侧不等时会偏转。落点还取决于出口遮挡和目标高度。超过 512 颗同时点燃的组合未验证。

| AB | X 分量系数 | Z 分量系数 |
| --- | --- | --- |
| 00 | −(L + R) | R − L |
| 01 | L − R | L + R |
| 10 | L − R | −(L + R) |
| 11 | L + R | R − L |

**爆炸遮挡。** [原版采样](../tests/vanilla-pearl/Exposure.java)直接读取 `ServerExplosion.getSeenPercent`，两版分别记录连接栅栏、有支撑脚手架和有底板的脚手架，3 个爆心高度与 5 个珍珠高度共 45 组。[回归](../tests/pearl.test.mjs)把不同高度的珍珠放在同一次冲击中核对，防止跨高度复用脚手架形状。

#### 八发示例与独立弹道

[原版实验](../tests/vanilla-pearl/Experiment.java)对 Java 1.21.4 和 26.4 分别采样。1.21.4 使用相应的 `EntityType`、区块运算检查及方块放置标志。离线测试直接读同目录的逐刻数据。每版覆盖以下场景。

- 24 种布置，包括水中初生、气泡柱起伏、遮挡、同刻最多 32 次爆炸、高速穿过细雪、命中玻璃板、末影箱、末地烛和花盆。逐刻核对位置、速度和是否命中。另在其中 5 组检查木压力板是否通电，覆盖击中支撑物当刻和珍珠包围盒跨过方块底面的情况。命中后额外用 Lens 检查压力板复查时能够释放。
- 种子 0 的八发 TNT 实验逐刻核对 0–91 gt 珍珠的位置、速度和命中时刻。对 TNT 比较 0、78、79 gt 的位置和速度及 80 gt 的移除。Java 场景高 120 格，比较前平移坐标，绝对误差容限为 1e-10。1.21.4 命中高度 15.178616712，26.4 为 15.178617084。两版都命中 `(50, 15, 4)`。
- 两版分别以种子 0 至 127 重复试射。比较 80 gt 冲击后及首次命中或离开实验区时的位置、速度和命中标志。实验区采用投影局部坐标，X 在 0 至 55，Z 在 0 至 9，Y 不低于 −4，最长 600 gt。每版有 63 发击中靶墙，其中种子 0 和 91 击中中心格。其余 16 发命中别处，49 发离开实验区。这个比例只描述该组输入。
- `motion.tsv` 的 0、128、129 组都用种子 0，分别为自然起伏、初始 X 速度 0.01 和原版实验里在 80 gt 珍珠移动后、TNT 运算前人为清零。每组记录受冲击前和命中时的读数。前两组在 Lens 复现，第三组只用于隔离上浮速度的影响。直接在 Lens 的 79 gt 手动清零后，下一刻仍有重力和阻力。
- Java 直接创建点燃的 TNT，先运算珍珠，再按初始高度从低到高运算 TNT，期间不推进方块和流体计划刻。Lens 在 0 gt 依次触发八个拉杆，关闭动态水流，远处的靶墙和距离标志使用相同碰撞体积的彩色方块。对照范围限于这组物理条件，未检验原版整机点火、自然实体调度和玩家传送。两版的 128 发都以各自核心的采样为准。

```powershell
node --experimental-strip-types --test --test-isolation=none tests/pearl.test.mjs
npm run build
node --experimental-strip-types tests/pearl-demo.mjs
node --experimental-strip-types tests/pearl-series.mjs
node tests/pearl-browser.mjs
```

`pearl-series.mjs` 生成两版的逐发记录 `Pearl-Cannon-Seeds.csv`。`pearl-demo.mjs` 生成三份回放和初始投影，核验重开、回退和落点。浏览器测试核对 75、80、91 gt 的事件跳转、冲击和命中读数。另可给 `node --experimental-strip-types tests/pearl-inlet.mjs` 传入本机 QQDT1794 小型珍珠炮的原始投影路径。这是从上方静止下落的对照实验，只在副本的 `(35.5, 9.5, 39.5)` 放入一颗静止测试珍珠，观察 250 gt，生成 `test-output/QQDT1794-Inlet.lens`。生成后运行 `node tests/pearl-browser.mjs --inlet` 还可检查入口回放。原件和该回放都不加入分发包。

### 多种子与掉落显示

- `tests/seed-scan.test.mjs` 核对独立样本的回放、区域复位和库存差异、按坐标统计的破坏频率、关闭破坏掉落时的实体和投掷行为。构建后运行上面的 `sand-cannon.mjs` 和 `drop-demo.mjs` 生成示例。大炮实验额外生成未清空样本 `Sand-Cannon-Miss.lens` 和关闭破坏掉落的 `Sand-Cannon-NoDrops.lens`。
- `node tests/seed-browser.mjs` 检查热图、CSV、取消、切换标签、另存失败样本和重新打开关闭掉落的记录。命令后可附一个或多个本地客户端 JAR 路径，逐个核对水流冲下红石粉时实际绘制的位图，测试不保存客户端贴图。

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

构建完成后，`npm run accept` 运行 26 组验收任务，包含浏览器测试与示例生成。可用 `npm run accept -- "本地客户端.jar" "..\Lens-Tests\Trio"` 加入本地材质、时钟和世吞。运行和打包共用 `tests/acceptance-suite.mjs` 中的测试清单。运行 `npm run package:release` 生成 ZIP 和 SHA-256 清单，并让断网浏览器打开包内实际页面、分区练习和十四份回放。打包验收还会在解压目录运行示例和命令行，用脚本读取十四份回放，另存一个分支，再核对浏览器的两路探针读数。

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
