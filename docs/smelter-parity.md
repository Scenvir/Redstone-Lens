# 1,728 炉地毯熔炉组的原版对照

本地回放 `test-output/smelter/Liuyun-1728.lens` 打开在 **459 gt**，步进一刻即可看到首批成品。回放保留 0 至 1,200 gt 的时间轴。600 gt 有 927 座熔炉点亮，753 gt 最后一件成品出炉。回放和第三方投影只保存在本机。

## 这台机器做了什么

[生成输入](../tests/furnace-fixtures.mjs)时使用 Liuyun 的「1728 原盒地毯熔炉 v1.1」副本。将样品箱中已有的潜影盒移到输入箱，盒内有沙子、橡木原木和圆石各 576 件。0 gt 扳动 (9, 29, 48) 的拉杆，装置自行拆盒、分料、复制并回收地毯，烧炼后运走成品。没有预先给每个炉子放入原料。

- 投影含 22,106 个方块，其中有 4,919 个漏斗、1,728 座熔炉和 1,028 个投掷器。Lens 采用投影数据版本 3955、原点 (0, 0, 0)，开启物流和实体，沿用已有水流，关闭动态水流、加载时刷新及日光更新。
- [服务器实验](../tests/vanilla-smelter/Experiment.java)在独立世界中启动 Java 1.21.4 和 26.4 核心。固定 4 × 4 区块，直接写入区块节并按投影顺序注册方块实体，通过数据修复器升级方块实体数据，跳过告示牌文字。游戏核心和用户存档不作修改。
- [比对程序](../tests/vanilla-smelter/compare.py)逐刻读取每座熔炉的点亮状态，以及输入、燃料、成品槽的物品种类和数量。只存初态和变化，炉内共 14,484 条记录。另按顺序核对所有复制地毯的生成刻、来源方格和颜色。

## 实测结果

**两版各 25,920 次地毯掉落的生成记录完全一致。** 每炉产出一件，玻璃、木炭和石头各 576 件。两版全部 1,728 座炉子的点火、熄火、产出和取走成品的刻数均与 Lens 相同。Lens 每刻末统计到的实体峰值为 626，结束剩 24 个，没有触发实体或物流上限。

| 每个引擎使用的随机条件 | 1.21.4 与 Lens 相同的炉内记录 | 26.4 与 Lens 相同的炉内记录 |
| --- | ---: | ---: |
| 独立随机散落，本次实测 | 14,483 / 14,484 | 14,484 / 14,484 |
| 统一地毯生成偏移、初速和实体随机种子 | 14,484 / 14,484 | 14,484 / 14,484 |

独立随机试验里，(15, 21, 6) 的燃料槽在 587 gt 从 64 张浅灰色地毯减到 63 张。1.21.4 在 592 gt 补回，26.4 和 Lens 都在 588 gt 补回。各次试验的偏差位置和数量可能改变。比对程序只允许单张地毯回补时间有变化，并单独列出每处差异。统一随机条件时任何时差都会导致测试失败。

只统一初速和出生点仍会出现波动。物品卡进方块后，原版还会随机选择脱困冲量的大小。受控试验先记录原版实际的生成格，再为每个地毯实体设置相同的格内偏移、初速和随机种子。后续碰撞、合并、漏斗吸取及炉内变化均由各自引擎计算。该对照没有验证所有掉落物逐刻轨迹，也不能从投影恢复原存档的随机状态和方块实体注册历史。

## 性能和修复

- 漏斗反复遇到满容器时，先检查目标槽位。炉顶与炉侧分别记录满载状态，槽位改变立即更新。物品默认堆叠上限按 ID 缓存，每组物品的自定义上限仍单独检查。
- 活塞移动时，临时占位会让原位置的珊瑚失去支撑。原位置上方的地毯掉落，移动前保存的副本继续移动。关闭破坏掉落时只保留移动副本。
- 含水树叶下方的浅水格按完整水面计算物品浸入深度。物品在各自动作结束时查找可合并的同类物品，排在后面的物品此刻尚未移动。脱困冲量按实体独立计算，仅在首次受挤时创建随机数生成器。

计时覆盖拉杆操作到 1,200 gt，包含 600 gt 时的点亮数检查。每轮复位后重新运行并检查最终 1,728 座熔炉。两边各跑 5 轮，取后 3 轮中位数。启动、导入、复位、逐刻跟踪、渲染和 20 TPS 等待不计时。原版服务器还承担世界与区块调度。测试机使用 i9-13900H、Node 24.22.1，Java 配置为 4 个可用处理器和 1,550 MiB 最大堆内存。同机负载会影响结果。

下表为本机串行复测结果。相同投影按原数据版本在构建版 Lens 中运行，吞吐量约为两份原版核心中较快者的 1.47 倍。其他机器和负载见[整机性能与原版对照](performance.md)。

| 引擎 | 1,200 gt 中位耗时 | 平均每 gt |
| --- | ---: | ---: |
| Lens | 6,495.66 ms | 5.41 ms |
| Java 1.21.4 | 9,542.27 ms | 7.95 ms |
| Java 26.4 | 9,687.29 ms | 8.07 ms |

## 复现

在仓库根目录运行。小型机制测试无需任何第三方投影。

```powershell
node --experimental-strip-types --test --test-isolation=none tests/smelter.test.mjs
```

整机回放需要同级目录 `lens_final_test/04 熔炉组/` 中的 Liuyun 投影。下列命令在本机生成回放并重新打开，确认 459 gt 还没有产物、460 gt 出现第一批，直至 1,200 gt 成品均已取出。

```powershell
node --experimental-strip-types tests/final-furnaces.mjs ../lens_final_test Liuyun BoxOn
node --experimental-strip-types tests/vanilla-smelter/machine.mjs replay
```

两版复测需要本机 `Lens-Tests/Parity` 的隔离服务器实验环境及对应的游戏核心。先运行 `npm run build` 生成脚本接口。以下各步按序执行，最终得到 `test-output/smelter/comparison.json`。独立随机、统一随机以及计时分别运行。计时使用自然散落并关闭跟踪回调。

```powershell
node --experimental-strip-types tests/vanilla-smelter/machine.mjs prepare
node --experimental-strip-types tests/vanilla-smelter/machine.mjs trace
python tests/vanilla-smelter/run.py trace
python tests/vanilla-smelter/run.py controlled
python tests/vanilla-smelter/run.py bench
node --experimental-strip-types tests/vanilla-smelter/machine.mjs dist
python tests/vanilla-smelter/compare.py --controlled --dist
```

另用本地 6 份 1,728 炉和 3,456 炉投影做了 26 组工况，包括空转、启动、直接入炉、漏斗供料，以及地毯机的投盒和投盒开机。与 `Lens-Tests/MIS` 的两版历史服务器记录分别核对，所有主炉点亮时刻及每版 19,008 件首件产物的时刻、坐标、种类都一致。这组检查复用了原版记录，覆盖范围小于上面的整机逐刻对照。

```powershell
node --experimental-strip-types tests/final-furnaces.mjs
python tests/vanilla-smelter/corpus.py
```
