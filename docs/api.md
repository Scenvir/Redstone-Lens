# Redstone Lens 脚本与命令行

从 GitHub Release 下载并解压 ZIP，装好 Node.js 24，在解压目录打开终端。无需运行游戏或安装 npm 依赖。只用浏览器时，直接打开 `Redstone-Lens.html` 即可。

## 先试两盏灯

```powershell
node .\example.mjs
node .\lens-cli.mjs .\ProbeHandoff.lens --at 1,1,3 --csv
node .\lens-cli.mjs .\ProbeHandoff.lens --trace 1,21
node .\lens-cli.mjs .\ProbeHandoff.lens --at 2,1,3 --toggle --step 4 --save .\lamp-off.lens
```

第 1 gt，两盏灯的刻末读数都是 15。示例会打印每次检查时的有效供电路数。A 经历 `1 → 2 → 1`，B 经历 `1 → 0 → 1`。B 在事件 #21 检查到断电，沿路径可找到 #19 的拉杆操作。到第 5 gt 复查时 B 又有电了。最后一条命令从第 5 gt 关掉 B 的右侧拉杆，把新回放拖进浏览器，可见第 9 gt 时 A 仍亮，B 已熄灭。再次运行前请换一个输出文件名。

## 在自己的脚本中使用

把下面的内容存成与 `lens.mjs` 同目录的 `experiment.mjs`，运行 `node .\experiment.mjs`。TypeScript 可从同目录的 `lens.d.mts` 读取类型。`Lens.version` 是当前程序版本。

```js
import { Lens } from './lens.mjs'
import { writeFile } from 'node:fs/promises'

const s = await Lens.open(new URL('./ProbeHandoff.lens', import.meta.url))
const lamp = s.at(1, 1, 3)
const lever = s.at(2, 1, 3)
if (!lamp || !lever) throw Error('找不到灯或拉杆')

const base = s.snapshot()
for (const limit of [3, 4]) {
  s.restore(base)
  lever.toggle()
  const off = s.runUntil(() => lamp.power === 0, limit)
  console.log({ limit, off, tick: s.tick, power: lamp.power })
}
await writeFile('experiment.lens', await s.serialize(), { flag: 'wx' })
```

两个试验都从第 5 gt 开始。等 3 gt 时灯还亮着，等 4 gt 时已熄灭。`serialize()` 异步返回回放字节，示例使用 `wx` 避免覆盖旧文件。

## 打开、定位与读取

- `await Lens.open(path, options)` 接受本地路径或 `file:` URL。`await Lens.from(bytes, options)` 接受 `Uint8Array` 或 Node 的 `Buffer`，可用 `name` 指定原投影文件名。支持 `.litematic`、`.lens` 回放及编辑副本。编辑副本以编辑完成的结构开始模拟，再保存会生成模拟回放。
- `options` 可省略。`tick` 指定起始游戏刻，默认是回放保存刻，投影从 0 开始。第 0 gt 也会执行记录在该刻的操作。保存刻超过 1,000,000 gt 时需显式指定起始刻。`origin: [x,y,z]` 设置世界原点，三个值均须为 32 位有符号整数。
- 可按需覆盖布尔选项 `physics`、`transport`、`daylight`、`refreshOnLoad`。单独打开投影时，前两项开启，后两项关闭。回放沿用已保存的设置，含发射操作时必须开启实体模拟。`throwChoice` 可选 `auto`、`modern`、`1.21.4`、`1.21.1`、`1.20.1`，只影响部分投掷物规则。`auto` 依据投影数据版本选择。
- `s.info()` 返回版本、原点、模拟选项、方块和实体数量、探针读数、静态处理的方块 ID 与数量、库存未知或排除的数量。`sourceVersion` 只在读取回放时提供。`entities` 是初始实体总数，`simulatedEntities` 是当前参与模拟的数量。
- `s.at(x,y,z)` 使用投影局部整数坐标，空位返回 `undefined`。`s.find('lever')` 返回所有可见的同类方块，也接受 `minecraft:lever`。`s.byIndex(i)` 按本次模拟内的编号查找，可用于计划刻的 `i`。跨投影请按坐标重新定位。
- 保存方块对象可以跟随活塞推动的元件。观察固定位置时每次重新调用 `at`。方块提供 `index/id/pos/state/power/hidden/extended/inventory`。`read()` 返回当前读数副本，可能带 `bud.signal` 和 `bud.waiting`。`power` 与探针读数一致，例如灯亮或漏斗锁定都读作 15。`inventory` 是参与运输的库存，包含槽位 `slot`、物品 `id` 和数量 `count`，缺失时不能据此判断容器为空。
- `s.entities()` 返回当前模拟实体的副本，含 `index/id/pos/velocity/state`，按实体种类附带 `item`、`cargo`、`enabled` 或 `fuse`。动态生成的物品等用负编号，移除后编号可能复用。要查同刻投出又被收走的物品，请同时查看 `micro` 中的刻内事件。

## 操作、时间与分支

- `s.tick` 是当前 gt。`s.step(n = 1)` 前进非负整数个 gt，返回新刻数。`s.runUntil(predicate, limit)` 先检查当前状态，再逐刻检查至多 `limit` 步。条件同步接收会话且只能读取，满足时返回 `true`，超时返回 `false` 并停在末刻。仅在刻内出现的脉冲请查历史。
- `block.toggle()` 操作拉杆等交互元件。`block.pulse(width)` 给拉杆、按钮或压力板注入 0 至 1,200 gt 的测试脉冲。0 gt 在同一刻先翻转再恢复。`block.input('cycle')` 调整中继器或比较器，`input('level', n)` 设置模拟量输入 0 至 15，`input('update')` 更新自身，`input('neighbors')` 通知邻位。移动中或操作不适用时抛出异常。
- `s.launch(index, [vx,vy,vz])` 设置已有模拟实体的速度，每轴范围为 −4 至 4 格/gt。编号取自 `entities()`。
- 新操作按调用顺序追加在当前刻已执行的操作之后。提前打开回放后，直接步进会执行原有的后续输入。第一次新操作会替换未来的操作分支。增删探针保留未来输入。
- `s.snapshot()` 返回仅在当前会话可用的令牌，`s.restore(token)` 恢复时间、操作分支和探针，返回恢复到的 gt。可反复恢复。快照依靠初态和操作重放，较长的实验恢复成本较高。需要跨进程保存时请用 `serialize()`。

## 微时序与探针

| 调用 | 结果 |
| --- | --- |
| `s.probe(block)`、`s.unprobe(block)`、`s.probes` | 添加、移除或读取最多 8 个探针。添加返回该方块。未预设探针也能查询历史 |
| `block.history(tick)` | 截至指定刻的最近 256 gt，最多保留最近 8,192 条事件。`initial` 为保留段前的读数，`dropped` 为因容量丢弃的条数 |
| `block.inputs(tick)` | 从上述历史筛出含输入采样的事件。只看指定刻时再用 `.filter(e => e.tick === tick)` |
| `s.micro(tick)` | 指定刻的深度微时序。`total` 为总数，`events` 最多返回前 4,096 条，`counts` 按阶段统计 |
| `s.trace(tick, order, lookback)` | 从指定深度事件号沿触发路径回查。`block.traceCause(tick, order, lookback)` 还会核对归属，省略事件号时从该元件最近事件开始，无事件则返回 `undefined` |
| `s.scheduledTicks()` | `block`、`fluid` 两个队列副本，按到期刻 `due`、优先级 `priority`、插入顺序 `order` 排列。区块暂停可能延后实际执行 |
| `s.scan(axis, stride = 1)` | 沿 X、Y、Z 轴之一（0、1、2），步长非零。返回基准以外 15 个原点及首次可见的方块差异 `difference`。只比较刻末和操作后的状态、位置与读数，不能排除刻内或实体差异 |

历史查询默认截至当前刻，按需重放，不推进主模拟。`history().events` 里的 `tick` 和 `order` 共同定位一次检查。`inputs` 缺失表示没有采样，空数组表示检查时无有效供电。数组内的多路输入同时有效，判断接通先后要比较事件号。`via` 是导电中转位置，`qc` 表示准连接，`role` 标记后端、侧面或支撑面。若某一路有 `source`，可用 `s.trace(source.tick, source.order)` 追查这一路上次信号变化。

`rows` 给出每个事件之后的读数、已断开的输入和供电是否变化。`pulses` 包含完整高电平脉冲，宽度可为 0 gt。最近至少三个完整周期的周期和高电平时长一致时，`rhythm` 给出周期、脉宽、周期数和占空比（0 至 1）。

`trace` 默认回看此前 16 gt，可指定 1 至 256 gt。每段最多 64 步，保留最近 32,768 条前驱事件。`steps` 从目标往前排列，`stop` 指示手动输入、载入、窗口、深度、容量或未知来源。若因深度或时间窗口中止，可从末步的 `tick/order` 再查，必要时增加回看范围。`feedback` 标记可能的反馈位置，不能单独证明周期。

## 命令行速查

执行 `node .\lens-cli.mjs --help` 查看完整参数。源码仓库安装依赖后也可用 `npm run lens -- 文件.lens --pending`。

1. 打开文件，可用 `--tick N` 和 `--origin X,Y,Z`。以负号开头的坐标请写成 `--origin=-64,32,0`。
2. 可用 `--at X,Y,Z` 选中方块，`--probe` 加探针。操作最多选一个，支持 `--toggle`、`--pulse N`、`--level N`、`--cycle`。
3. `--step N` 在操作后推进。查询最多选一个，支持 `--find ID`、`--entities`、`--pending`、`--micro N`、`--trace N,K`，以及需要选择方块的 `--history` 或 `--csv`。默认输出 JSON 摘要或所选方块的最终读数。CSV 每行对应一次事件，`inputs` 一列给出有效输入路数。
4. `--save 新文件.lens` 另存回放。失败时向标准错误输出原因并返回非零退出码。一次试验需要多次操作时请用脚本。

**分享前检查数据。** 回放一般内嵌原始投影，可能含容器、实体、告示牌及编辑和操作记录。原始投影最多 64 MiB，记录最多 16 MiB。精确复现时请同时保留当时的程序版本。
