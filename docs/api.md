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
- 可按需覆盖布尔选项 `physics`、`transport`、`daylight`、`waterFlow`、`explosions`、`noDrops`、`refreshOnLoad`。单独打开投影时，前两项开启，其余关闭。回放沿用已保存的设置，含发射操作时必须开启实体模拟。`throwChoice` 可选 `auto`、`modern`、`1.21.4`、`1.21.1`、`1.20.1`，只影响部分投掷物规则。`auto` 依据投影数据版本选择。
- `s.info()` 返回版本、原点、模拟选项、方块和实体数量、探针读数、静态处理的方块 ID 与数量、库存未知或排除的数量。`sourceVersion` 只在读取回放时提供。`entities` 是初始实体总数，`simulatedEntities` 是当前参与模拟的数量。
- `s.at(x,y,z)` 使用投影局部整数坐标，空位返回 `undefined`。`s.find('lever')` 返回所有可见的同类方块，也接受 `minecraft:lever`。`s.byIndex(i)` 按本次模拟内的编号查找，可用于计划刻的 `i`。跨投影请按坐标重新定位。
- `{ explosions: true, seed: 0 }` 启用 TNT 爆炸并指定模拟种子，需要开启实体运动。种子可独立设置，范围为 0–4294967295。命令行支持 `--explosions`、`--seed 0` 和 `--water-flow`。打开已有回放并覆盖种子，会从初态重算到请求的刻数。未指定种子的旧回放保持原有随机逻辑。
- `{ noDrops: true }` 或命令行 `--no-drops` 关闭破坏产生的掉落物，包括被破坏的容器库存。仍然模拟原有物品、投掷、冲击和下落。默认关闭此选项，`s.info().noDrops` 返回当前值。可用 `{ noDrops: false }` 覆盖已有回放的设置。
- `info().blasts` 在首次爆炸前为 `undefined`，爆炸后提供累计次数 `count`、破坏格数 `destroyed`、连锁点燃数 `chains`、累计受冲击实体次数 `pushed`、累计炸毁的掉落物堆数 `lost` 和最近一次的 `last.tick`、`last.center`、`last.destroyed`。爆心使用投影局部坐标。破坏格数包含连锁点燃和失去支撑而脱落的方块。用 `find` 或 `at` 检查剩余方块。`entities()` 可能同时包含 TNT 和掉落物，请用 `id` 区分，物品数量见 `item.count`。
- `physics: true` 时，`s.at(x, y, z).input('update')` 可触发悬空重力方块的下落检查，`refreshOnLoad: true` 在载入时检查所有元件。下落期间 `s.entities()` 中对应实体的 `id` 为 `falling_block`，`block` 为 `sand` 等方块名。落地后用 `s.at(...)` 查看方块，无法放置时检查掉落物。
- 传入 `{ waterFlow: true }` 开启投影包围盒内的动态水流与主世界熔岩。用 `info().waterFlow` 查看开关，用 `scheduledTicks().fluid` 检查计划刻。普通水的水位由 `at(x, y, z)?.state.level` 返回，字符串 `'0'` 表示水源，`'1'` 到 `'7'` 表示平流，`'8'` 到 `'15'` 表示落水。退水后空格的 `at` 返回 `undefined`。成石后用 `at(x, y, z)?.id` 检查产物。
- 保存方块对象可以跟随活塞推动的元件。观察固定位置时每次重新调用 `at`。方块提供 `index/id/pos/state/power/hidden/extended/inventory`。`read()` 返回当前读数副本，可能带 `bud.signal` 和 `bud.waiting`。`power` 与探针读数一致，例如灯亮或漏斗锁定都读作 15。`inventory` 是参与运输的库存，包含槽位 `slot`、物品 `id` 和数量 `count`，缺失时不能据此判断容器为空。
- `s.entities()` 返回当前模拟实体的副本，含 `index/id/pos/velocity/state`，按实体种类附带 `item`、`cargo`、`enabled` 或 `fuse`。动态生成的物品等用负编号，移除后编号可能复用。要查同刻投出又被收走的物品，请同时查看 `micro` 中的刻内事件。

## 操作、时间与分支

- `s.tick` 是当前 gt。`s.step(n = 1)` 前进非负整数个 gt，返回新刻数。`s.runUntil(predicate, limit)` 先检查当前状态，再逐刻检查至多 `limit` 步。条件同步接收会话且只能读取，满足时返回 `true`，超时返回 `false` 并停在末刻。仅在刻内出现的脉冲请查历史。
- `block.toggle()` 操作拉杆等交互元件。`block.pulse(width)` 给拉杆、按钮或压力板注入 0 至 1,200 gt 的测试脉冲。0 gt 在同一刻先翻转再恢复。`block.input('cycle')` 调整中继器或比较器，`input('level', n)` 设置模拟量输入 0 至 15，`input('update')` 更新自身，`input('neighbors')` 通知邻位。移动中或操作不适用时抛出异常。
- 末影珍珠另有 `pearl`。初始 `origin` 为载入或手动改速时的位置，首次有效冲击时更新为受冲击位置。`boosts` 按实际冲击计数，同刻可多次累加，`lastBoost` 是最近一次的游戏刻。`beforeBoost` 和 `afterBoost` 给出该刻第一次有效冲击之前、最后一次有效冲击之后的三轴速度。实体可能已在该刻移动，前一刻末的速度会有所不同。`trail` 从首次冲击开始，保留最近 128 个位置。命中时 `hitTick` 记录游戏刻，`hitBlock` 是投影内方块坐标，命中实体时改用 `hitEntity` 编号。`pos` 为接触点，`velocity` 归零，`pearl.incoming` 保留命中前的速度。越界停止时，`pearl.exitVelocity` 保留停止前的速度。手动改速会清除上一次的冲击和命中记录。
- `s.launch(index, [vx,vy,vz])` 设置已有模拟实体的速度，每轴范围为 −4 至 4 格/gt。编号取自 `entities()`。
- 新操作按调用顺序追加在当前刻已执行的操作之后。提前打开回放后，直接步进会执行原有的后续输入。第一次新操作会替换未来的操作分支。增删探针保留未来输入。
- `s.snapshot()` 返回仅在当前会话可用的令牌，`s.restore(token)` 恢复时间、操作分支和探针，返回恢复到的 gt。可反复恢复。快照依靠初态和操作重放，较长的实验恢复成本较高。需要跨进程保存时请用 `serialize()`。

## 模拟玩家投珠

`s.throwPearl(player)` 在当前刻结束时从玩家的眼睛下方投出一颗末影珍珠，返回新实体的负编号。下一游戏刻开始飞行。原投影可以没有珍珠。需要开启实体运动，只有模拟 TNT 爆炸时才需要 `explosions`。

下面以 QQDT1794 小型珍珠炮的投影局部坐标为例。站在入口白色染色玻璃上，贴住东南角，朝正上方投出。坐标原点随投影裁剪范围而变。

```js
import { Lens } from './lens.mjs'
const s = await Lens.open('./cannon.litematic', { seed: 0, origin: [0, 128, 0] })
const radius = Math.fround(0.6) / 2
const id = s.throwPearl({ feet: [36 - radius, 4, 40 - radius], yaw: 0, pitch: -90, seed: 0 })
const pearl = () => s.entities().find(b => b.index === id)
s.step(4)
console.log(pearl().velocity) // [0, 0, 0]
s.step(11)
console.log(pearl().pos, pearl().velocity) // [35, 9.51, 40] [0, 1, 0]
s.step(46)
console.log(s.at(36, 12, 39).state.powered) // 61 gt 钟受电，'true'
s.step()
console.log(pearl().velocity) // 62 gt [0, 1, 0]
s.step(67)
console.log(pearl().pearl.hitBlock) // 129 gt [35, 22, 40]，脚手架
```

| 参数 | 含义 |
| --- | --- |
| `feet` | 投影局部坐标，玩家脚底中心，允许小数 |
| `yaw`、`pitch` | 角度制。水平朝向 0° 向南，−90° 向东。俯仰角 −90° 朝上，90° 朝下 |
| `crouching` | 默认站立，设为 `true` 用潜行眼高 |
| `velocity`、`onGround` | 玩家已知速度，每轴 ±4 格/gt，默认静止。水平速度参与投掷，只有显式设置 `onGround: false` 才叠加垂直速度 |
| `seed` | 可选的单颗珍珠随机种子，取 0 至 4294967295 的整数。省略时，Lens 用模拟种子加上本会话此前成功投珠的次数，按 32 位无符号整数回绕。指定种子会固定本发散布。投珠不消耗 TNT 随机序列 |

`.lens` 保存投珠动作和参数，支持跳转、事件前后步进、快照、微时序、选址与种子扫描。用 `s.scanSeeds()` 改变散布时应省略单发种子。传入的姿态和速度表示使用物品当刻的状态。暂不创建持续存在的玩家，不检查站位可达性、背包和冷却，不模拟玩家碰撞、命中传送或珍珠加载。投珠与其他普通实体共享 1024 个名额，命中标记仍占名额。容量满时投珠会抛出异常。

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

## 多种子实验

`s.scanSeeds(options)` 从同一初态按完整操作记录重放，不改变会话。必填 `start`、`count`、`tick`。默认分散取样，`stride: 1` 连续取样。间隔支持 32 位正奇数。可省略 `goal` 只统计爆炸，也可以指定 `'clear'` 或 `'restore'`。检查范围含两个端点。清空检查把水等流体也算作占用。复位检查比较初态与检查刻末的方块、属性、读数、移动状态和可读库存，不比较实体、冷却、计划刻或中途状态。

```js
import { Lens } from './lens.mjs'
import { writeFile } from 'node:fs/promises'

const s = await Lens.open('Sand-Cannon.lens')
const report = s.scanSeeds({
  start: 0, count: 32, tick: 112,
  goal: { mode: 'clear', from: [6, 1, 7] },
})
const miss = report.trials.find(t => t.differences)
if (miss) await writeFile('miss.lens', await report.replay(miss.seed), { flag: 'wx' })
```

`trials` 按种子顺序给出爆炸次数、破坏格数和 `warnings`。有目标时还给出剩余格数 `remaining`、差异格数 `differences` 和首个差异坐标 `first`。区域可用 `to` 指定另一角。`frequencies` 记录每个坐标 `pos` 发生过爆炸破坏的样本数 `count`。调用 `report.replay(seed)` 可保存本批任一种子的回放。

## 扫描活塞门

先用包内的两格小门试跑。它初始全开，拉杆在 `0,1,0`。两块史莱姆被推到门洞时，两个格子都应被占用，拉杆复位后门洞应再次清空。

```powershell
node .\lens-cli.mjs .\DoorBench.litematic --at 0,1,0 --door 3,1,0:3,1,1 --axis x --widths 0,6 --out .\door-results
```

打开新目录中的 `index.html`，逐档点选查看结果。小门最快通过的是脉宽 3 gt，完整周期 6 gt。留出 ±1 gt 脉宽容差时，选 4 gt，周期 8 gt。`--out` 只创建新目录，已有目录会报错。也可省略，只看终端 JSON。

```js
const door = await Lens.open('./DoorBench.litematic')
const result = door.scanDoor({
  input: [0, 1, 0], from: [3, 1, 0], to: [3, 1, 1], axis: 0,
  widths: [0, 6], cycles: 10, minHold: 1, maxPeriod: 120
})
console.table(result.trials)
if (result.failure) {
  await writeFile('failed.lens', await result.replay('failure'), { flag: 'wx' })
}
```

上例沿用前面的 `Lens` 与 `writeFile` 导入。`scanDoor` 同步运行，每档从当前刻复制一条分支。原模拟的时间、探针和未来操作保持不变。长回放需要从初态重放前缀，建议从静止的早期状态开始。

| 参数 | 含义 |
| --- | --- |
| `--at` / `input` | 输入方块的投影坐标。`--origin` 单独指定世界原点。比较脉宽时应固定原点 |
| `--door` / `from`、`to` | 门洞两角，含边界，最多 20 万格。初始须全开或全闭，且 `pending` 为零 |
| `--axis` / `axis` | 贯穿方向。命令行用 x、y、z，脚本用 0、1、2。单层可省略。有厚度时沿该方向任意一格有方块即算这一列被挡 |
| `--drive` / `drive` | 拉杆默认用 `lever`，在两个刻末分别拨动，宽度 0 表示同刻连拨。`pulse` 模拟测试脉冲，要求输入初始无电，释放时序与手动拨杆不同。音符盒默认 `note`，每轮调音一次，无需脉宽 |
| `--widths` / `widths` | 默认逐个测试 0 至 40 gt，端点范围 0 至 1,200。中间档位也可能失败 |
| `--cycles` / `cycles` | 每档连续复测轮数，默认 10，最少 3 |
| `--limit` / `maxPeriod` | 第一轮寻找完整复位的时间上限，默认 120 gt。宽脉冲需要相应增加上限 |
| `--hold` / `minHold` | 门洞达到相反状态并连续停稳的最少刻数，默认 1 gt |

**通过条件。** 每刻检测门洞，`movingPistons` 非零时不计入保持时间。必须先达到相反状态，再回到初态。复位时要求 `pending` 为零，包括方块和流体计划刻、活塞待执行动作及移动。逐个检查可见方块的位置、类型、状态、读数和参与模拟的库存，允许作为输入的音符盒改变音高。未覆盖完整实体状态、未识别库存及全部内部计时器。选区按方块占位计算，无法判断玩家碰撞箱能否穿过特殊方块。

**周期与容差。** 第一轮找到最早的完整复位刻，后续轮次用同一周期连续触发，任一轮失败即淘汰该档。`fastest` 是所测档位中通过的最短完整复位周期。提前重触发的重叠运行、首轮通过但后续失败时改用更长周期，均不在搜索范围内。`tolerant` 取连续三档的最大周期，再以这个周期分别复测三档和混合序列，按最短通过周期推荐中心档。`sequence` 记录混合输入。结果限于给定原点、版本和试验序列。

`trials` 中 `reached` 是第一次达到目标的相对刻数，`hold` 是本轮最长连续保持时间，成功时取多轮的最小值。失败时 `failedAt` 给出绝对游戏刻，`difference` 给出按方块编号找到的首个复位差异。`failure` 优先选通过档之后的首个失败，方便发现中间失效的脉宽。用 `replay('fastest')`、`replay('tolerant')` 或 `replay('failure')` 可单独导出存在的分支。回放保留原有探针，并在空余槽位添加输入和活塞。CLI 同时写入 `trials.csv` 与 `report.json`。

## 命令行速查

执行 `node .\lens-cli.mjs --help` 查看完整参数。源码仓库安装依赖后也可用 `npm run lens -- 文件.lens --pending`。

1. 打开文件，可用 `--tick N` 和 `--origin X,Y,Z`。以负号开头的坐标请写成 `--origin=-64,32,0`。
2. 可用 `--at X,Y,Z` 选中方块，`--probe` 加探针。操作最多选一个，支持 `--toggle`、`--pulse N`、`--level N`、`--cycle`。
3. `--step N` 在操作后推进。查询最多选一个，支持 `--find ID`、`--entities`、`--pending`、`--micro N`、`--trace N,K`，以及需要选择方块的 `--history` 或 `--csv`。默认输出 JSON 摘要或所选方块的最终读数。CSV 每行对应一次事件，`inputs` 一列给出有效输入路数。
4. `--save 新文件.lens` 另存回放。失败时向标准错误输出原因并返回非零退出码。一次试验需要多次操作时请用脚本。

**分享前检查数据。** 回放一般内嵌原始投影，可能含容器、实体、告示牌及编辑和操作记录。原始投影最多 64 MiB，记录最多 16 MiB。精确复现时请同时保留当时的程序版本。
