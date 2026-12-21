# 刷石机与主世界熔岩的原版对照

在 Java 1.21.4 和 26.4 上分别做了三组实验。自建的十六路刷石机检查连续生产、推石和回放，两台本地生炸机检查 TNT 点燃、水流输送、爆破和再生，另用 14 条小水道定位水和熔岩接触时的版本差异。各项计时见[性能对照](performance.md)。

## 在 Lens 中查看

下列文件生成在仓库的 `test-output/stone/`。将回放拖入 Lens，按一次单步就能看到关键变化。

| 回放 | 打开位置 | 下一刻 |
| --- | ---: | --- |
| `Stone16.lens` | 29 gt | 16 路同时成石。第一路的水格 (6, 1, 1) 变成石头 |
| `Reden-chaibao1-1.lens` | 102 gt | 首次爆破，爆心靠近 (5.49, 6.87, 5.49) |
| `Reden-chaibao1-2.lens` | 110 gt | 首次爆破，爆心靠近 (5.49, 4.06, 5.51) |

两个 Reden 回放只在持有本地投影的机器上生成。它们按原投影版本号 3953、模拟种子 0 运行，打开实体、动态水流与熔岩、爆炸破坏及正常掉落，保留底部开口和已有实体。400 gt 内各发生 10 次爆炸，累计破坏 650 和 495 块。脚本已验证保存、重开和继续运行后的爆破统计与实体读数一致。原投影未包含完整的下游收集系统，第二台原有的两个掉落物会从底部离开。破坏格数不能用于推断最终收集量。

## 生炸机逐刻核验

[原版记录器](../tests/vanilla-stone/Vertical.java)把两台机器放到同一独立存档的 (0, 128, 0) 和 (0, 192, 0)，保留原有红石状态、朝向、墙体形状和矿车位置。双方都在 (5, −1, 5) 补一块玻璃封住收集口，省略第二台的两枚已有掉落物，给初始水和熔岩约定 5、30 gt 的计划刻。安装时不触发额外邻居更新。第 1 gt 前各拨一次拉杆，第一台由开到关，第二台由关到开。

为分开检查运动和地形破坏，双方对每台机器各用独立的 Java 随机序列，种子 0 决定 TNT 初速度。每次爆炸前用当时的游戏刻重新设定爆炸随机序列。原版在 TNT 的移除回调中记录爆心和附近全部圆石，之后执行原版爆炸。Lens 的[对照脚本](../tests/vanilla-stone/vertical.mjs)在相同位置设置随机序列，关闭 Lens 的破坏掉落。普通回放继续使用 Lens 自己的连续随机序列，因此具体破坏数量会与受控实验有差异。

| 每份核心的受控实验 | 第一台 | 第二台 |
| --- | ---: | ---: |
| 0 到 400 gt 逐格核对次数 | 679,294 | 582,252 |
| 首次点燃 / 首次爆炸 | 24 / 103 gt | 32 / 111 gt |
| 点燃次数 / 爆炸次数 | 13 / 10 | 13 / 10 |
| TNT 实体刻 | 931 | 907 |
| 10 轮累计破坏圆石 | 657 | 502 |

两份核心均与 Lens 吻合。每台的点燃周期均为 30 gt。逐刻检查了投影包围盒内的空气、方块 ID、状态属性、活塞移动负载、矿车位置、TNT 数量、引信、位置和速度。两台机器的三轴位置、速度与爆心相对原版的最大分量绝对误差为 5.51 × 10⁻¹⁴。未对比普通掉落物、临时方块实体的内部进度和所有刻内通知顺序。

**为什么还要在爆炸前读一次圆石？** 很多位置在同一 gt 的流体阶段刚生成圆石，随后就被 TNT 炸掉。只看相邻两刻的结束状态，两次都是空气。脚本会先核对爆破前的每一格圆石，再核对该刻结束时留下的方块和破坏数。第一台十轮分别破坏 64、68、67、66、64、66、68、66、62、66 块。第二台分别为 50、50、50、50、50、50、51、50、50、51 块。

这次比对定位到几处会直接改变运行结果的机制。

- 活塞替换带电侦测器时，红石粉的输出按已替换的邻居重新计算，原位置的 TNT 仍可被点燃。带电侦测器到位后清除脉冲时，邻近红石粉保留之前的连接形状。
- 活塞和负载改变下方墙的覆盖范围。第一台第 20 gt 先有墙臂变矮，伸出的活塞底座还会露出朝前的一侧。
- 含水树叶会挡住水的扩散，接触流动熔岩仍能生成圆石。侦测器输出位置周围的更新可以提前唤醒熔岩，影响第二台第 134 gt 两格圆石的再生时间。
- TNT 按实际碰撞箱采样水流，在空气阻力与落地减速后接受水流推动。贴墙落水有向下分量，浅水推力还受浸入深度影响。1.21.4 与 26.4 对深度下沿的取值相差 0.001 格，第二台第 86 gt 已能观察到差别。

## 开启掉落的连续运行

另做一次 4,900 gt 的双机试验。沿用上述封底和随机条件，在双方开启正常掉落。两台机器各爆炸 160 次，前者累计破坏 10,375 块，后者 8,043 块。每版按爆炸时刻、机器编号、破坏数核查全部 320 次，未发现差异。原版在爆破前记录圆石位置，刻末检查其中变成空气的格数。Lens 读取当次爆破的破坏计数。此处没有逐格检查第 401 至 4,900 gt，也未比较每堆掉落物的合并、销毁或收集。

先运行 100 gt，再连续量 16 段，每段 300 gt、每台机爆破 10 次，不复位。原版让两台机器在同一区块内同时运行，扣除额外读方块和记录数据的时间。Lens 对两份独立投影依次推进相同刻数，用源码接口控制随机输入。汇总取末 8 段的中位数。

## 十六路生产与水道

[自建投影](../tests/vanilla-stone/machine.mjs)用四个中继器形成 30 gt 循环。每路开局已有一块石头，先拨动全部拉杆，4 gt 后复位。在 400 gt 内，每路输出方向排满 12 块，生成格留 1 块，共有 208 块石头，其中净增加 192 块。[原版记录器](../tests/vanilla-stone/Experiment.java)每刻检查 16 路是否完全一致，再记录第一路的变化。[常规回归](../tests/stone.test.mjs)以此检查 Lens 的每一路，每份核心核对 1,824,000 个位置与时刻的组合。计时单独进行，双方各跑 17 轮，取末 8 轮中位数。原版仅首轮开逐格记录。计时不含加载、复位和界面渲染。

[14 条水道](../tests/vanilla-stone/channels.mjs)另核对 0 到 155 gt 的方块类型和液位，包含平流与落水、接触含水楼梯和台阶、蓝冰与灵魂土、熔岩冲毁红石粉。两版分别使用原版记录。当前动态流体模拟限于投影边界内的主世界条件，不涵盖下界流速、存档原有计划刻或完整世界随机状态。

## 复测

下列命令在 `Redstone-Lens` 根目录运行。常规测试和自建回放只需项目依赖及支持 TypeScript 的 Node。

```powershell
node --experimental-strip-types --test --test-isolation=none tests/stone.test.mjs
node --experimental-strip-types tests/vanilla-stone/bench.mjs
```

重新采样需要同级 `Lens-Tests/Parity` 的双版本隔离服务器环境。先完成项目构建，再执行下面三步。

```powershell
node --experimental-strip-types tests/vanilla-stone/bench.mjs --prepare
python tests/vanilla-stone/record.py
node --experimental-strip-types tests/vanilla-stone/bench.mjs --verify --built
```

生炸机额外需要 `../Lens-Tests/Discovery/files/` 下的 `Reden-chaibao1-1.litematic` 和 `Reden-chaibao1-2.litematic`。只生成本地回放可直接运行最后一条命令。完整复测将结果写入 `test-output/stone/vertical-check.json`，原投影与相关回放不随仓库分发。

```powershell
node --experimental-strip-types tests/vanilla-stone/vertical.mjs --prepare
python tests/vanilla-stone/vertical.py
node --experimental-strip-types tests/vanilla-stone/vertical.mjs
python tests/vanilla-stone/vertical.py --continuous
node --experimental-strip-types tests/vanilla-stone/vertical.mjs --continuous
node --experimental-strip-types tests/vanilla-stone/vertical.mjs --replay
```
