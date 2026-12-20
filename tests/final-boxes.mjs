// Reproduce the two signed sample inputs. Generate local .lens replays from a
// modified in-memory copy, never package the source schematics with Lens.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chromium } from 'playwright-core'
import { inflate, parseNBT, fromTree } from '../src/litematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'
import { network, nested } from '../src/inspection.ts'
import { simulationParts, describeCircuit } from '../src/circuit.ts'
import { pistonLayout } from '../src/pistons.ts'
import { bodySpecs } from '../src/motion.ts'
import { rules } from '../src/compatibility.ts'
import { DebuggerCore } from '../src/tracing.ts'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'
import { inventory, replenished } from './stock-audit.mjs'

const root = process.argv[2] ?? '../lens_final_test'
const files = readdirSync(root, { recursive: true }).filter((f) =>
  /^MIS0(06|10).*\.litematic$/.test(basename(f)),
)
assert.equal(files.length, 2)
const ref = JSON.parse(readFileSync('test-output/final-machines.json'))
assert.equal(ref.lensVersion, lensVersion)
const results = []
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: process.env.LENS_GPU ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  page.setDefaultTimeout(180000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  if (process.argv[3]) {
    await page.locator('input[type=file]').nth(1).setInputFiles(process.argv[3])
    await idle()
  }
  for (const file of files)
    for (const pair of [false, true]) {
      const name = basename(file)
      const trial = ref.results.find((r) => r.name === name).runs.find((r) => r.feed?.sample)
      const tree = parseNBT(inflate(readFileSync(join(root, file))), true)
      const original = fromTree(tree, name)
      const at = (pos) =>
        original.parts.find((b) => b.kind === 'block' && b.pos.join() === pos.join()).nbt
      const src = at(trial.feed.sample),
        dst = at(trial.feed.p)
      assert.equal(src.Items.length, 14)
      assert.equal(dst.Items.length, 0)
      ;[src.Items, dst.Items] = [dst.Items, src.Items]
      if (pair) {
        dst.Items.length = 1
        const it = dst.Items[0]
        const list = it.components?.['minecraft:container'] ?? it.tag.BlockEntityTag.Items
        list.length = 2
      }
      const raw = writeNBT(tree)
      const loaded = fromTree(parseNBT(inflate(raw)), name)
      const parts = simulationParts(loaded)
      const blocks = parts.filter((p) => p.kind === 'block')
      const index = blocks.findIndex((b) => b.pos.join() === trial.pos.join())
      assert.equal(blocks[index].id, 'minecraft:note_block')
      const record = {
        tick: 600,
        end: pair ? 2400 : 30000,
        speed: 40,
        origin: [0, 0, 0],
        physics: true,
        transport: true,
        daylight: false,
        refreshOnLoad: false,
        throwChoice: 'auto',
        initialChunks: {},
        actions: [{ type: 'input', tick: 0, index, control: 'toggle', value: 0 }],
        probes: [],
        scopeOpen: false,
      }
      const bytes = await encodeRecording(name, raw, record)
      const { scene } = await decodeRecording(bytes)
      const all = simulationParts(scene)
      const cells = pistonLayout(
        describeCircuit(
          all.filter((p) => p.kind === 'block'),
          network(all),
        ).cells,
      )
      const bodies = bodySpecs(all.filter((p) => p.kind === 'entity'))
      const core = new DebuggerCore()
      const options = {
        physics: true,
        transport: true,
        origin: [0, 0, 0],
        chunks: {},
        ...rules(scene.version, 'auto'),
      }
      core.request({ type: 'load', cells, bodies, options, probes: [] })
      core.request(record.actions[0])
      const snapshots = [],
        placements = [],
        delivered = [],
        empty = []
      const initial = inventory(cells, bodies)
      const data = (it) => JSON.stringify(nested(it).map((i) => i.data))
      const samples = cells
        .find((c) => c.pos.join() === trial.feed.p.join())
        .stock.items.map(data)
        .sort()
      assert.equal(samples.length, pair ? 1 : 14)
      const lane = name.startsWith('MIS006') ? '17,8,16' : '18,9,23'
      const outputs = [
        ['string', lane],
        ['gunpowder', name.startsWith('MIS006') ? lane : '9,17,8'],
      ].map(([id, pos]) => ({
        id: 'minecraft:' + id,
        pos,
        index: cells.findIndex((c) => !c.hidden && c.pos.join() === pos),
      }))
      const seen = new Set(),
        remaining = samples.slice(),
        queued = samples.slice(),
        live = core.sim.cells
      const target = name.startsWith('MIS006') ? '30,10,23' : '30,11,39'
      const reception = name.startsWith('MIS006') ? '27,12,23' : '27,13,39'
      const itemCount = ({ index, id }) =>
        live[index].stock.items.reduce((n, it) => n + (it.id === id ? it.count : 0), 0)
      const reached = []
      const packing =
        !pair && name.startsWith('MIS010')
          ? {
              original: cells.findIndex((c) => !c.hidden && c.pos.join() === '10,17,10'),
              leaves: cells.findIndex((c) => !c.hidden && c.pos.join() === '35,21,20'),
              lava: [],
              crafts: [],
              emptyBox: [],
              routing: [],
            }
          : undefined
      let peak = 0
      for (const dest of outputs) assert.equal(itemCount(dest), 0)
      for (let tick = 1; tick <= record.end; tick++) {
        const f = core.request({ type: 'step', count: 1 })
        peak = Math.max(peak, core.sim.world.bodies.size)
        for (const { index, items } of f.inventories ?? []) {
          if (packing && ['35,19,22', '35,8,14'].includes(live[index].pos.join()))
            packing.routing.push([
              tick,
              live[index].pos.join(),
              items.map((it) => [it.id, it.count]),
            ])
          if (packing && live[index].pos.join() === '5,14,12')
            packing.emptyBox.push([tick, items.map((it) => [it.id, it.count])])
          if (
            packing &&
            live[index].pos.join() === '40,9,32' &&
            items.some((it) => it.id === 'minecraft:lava_bucket')
          )
            packing.lavaArrived ??= tick
          if (live[index].pos.join() !== reception) continue
          for (const it of items)
            if (it.id === trial.feed.id && nested(it).length && !seen.has(it)) {
              const match = remaining.indexOf(data(it))
              assert.ok(match >= 0, name + ' unexpected input contents at ' + tick)
              remaining.splice(match, 1)
              seen.add(it)
              reached.push(tick)
            }
        }
        if (packing)
          for (const c of f.changes) {
            if (c.boxId && c.pos?.join() === '36,8,14') packing.storeTick = tick
            if (live[c.index].pos.join() === '33,20,23' && c.state.east === 'true')
              packing.paneTick = tick
            if (live[c.index].pos.join() === '35,6,14' && c.state.east === 'tall')
              packing.wallTick = tick
            if (live[c.index].id === 'crafter' && c.state.crafting === 'true')
              packing.crafts.push([tick, live[c.index].pos.join()])
            if (c.fluidId === 'lava')
              packing.lava.push({ tick, pos: c.pos.join(), removed: c.hidden })
            if (c.index === packing.original && c.hidden) packing.broken ??= tick
            if (c.boxId && c.pos?.join() === '10,17,10' && c.index !== packing.original)
              packing.replaced ??= tick
            if (c.index === packing.leaves && c.state.waterlogged === 'true')
              packing.waterlogged ??= tick
          }
        for (const c of f.changes)
          if (c.boxId && c.pos.join() === target) {
            const box = live[c.index]
            if (!nested(box.deployed).length) {
              empty.push(tick)
              continue
            }
            const match = queued.indexOf(data(box.deployed))
            assert.ok(match >= 0, name + ' unexpected or duplicate box at ' + tick)
            queued.splice(match, 1)
            placements.push({ tick, stacks: box.stock.items.length })
          }
        if (pair)
          for (const dest of outputs)
            if (itemCount(dest) === 64 && !delivered.some((d) => d.id === dest.id))
              delivered.push({ id: dest.id, pos: dest.pos, tick })
        if (![600, 1200, 2400, 12000, 30000].includes(tick)) continue
        const complete = packing && tick === 30000
        const crafted = f.totals.crafted ?? 0
        assert.equal(crafted, complete ? 4 : 0)
        assert.deepEqual(
          inventory(live, core.sim.world.bodies.values()),
          complete ? replenished(initial) : initial,
        )
        const boxes = [...core.sim.world.bodies.values()].filter(
          (b) => b.item?.id === trial.feed.id,
        )
        const water = boxes.filter((b) => b.state === 'water').length
        const stopped = [...core.sim.world.bodies.values()].filter((b) => b.state === 'portal')
        const small = name.startsWith('MIS006')
        for (const b of stopped) {
          assert.ok(b.boat)
          assert.deepEqual(
            b.pos.map((v) => +v.toFixed(3)),
            small ? [28.5, 8.585, 15.5] : [28.5, 9.585, 31.5],
          )
        }
        if (tick >= 1200) assert.equal(stopped.length, 9)
        const cellsReached = [...new Set(boxes.map((b) => b.pos.map(Math.floor).join()))]
        const output = outputs.map((o) => ({ id: o.id, pos: o.pos, count: itemCount(o) }))
        if (pair && tick === 2400)
          assert.deepEqual(
            output.map((o) => o.count),
            [64, 64],
          )
        const { moved, ejected, collected, limited } = f.totals
        snapshots.push({
          tick,
          peak,
          portalBoats: stopped.length,
          reviews: f.reviews ?? [],
          water,
          cellsReached,
          received: reached.length,
          deployed: placements.length,
          output,
          conserved: true,
          crafted,
          placed: f.totals.placed ?? 0,
          flow: [moved, ejected, collected],
          limited,
          pending: f.pending,
        })
        assert.equal(limited, 0)
        if (tick === 600 && !pair)
          assert.deepEqual(
            [moved, ejected, collected],
            [trial.moved, trial.ejected, trial.collected],
          )
      }
      assert.equal(reached.length, samples.length, name + ' received at ' + reached)
      assert.deepEqual(remaining, [])
      assert.deepEqual(queued, [])
      assert.deepEqual(empty, [])
      // Direct stacks by local block position for the separate Java comparison.
      // Include empty containers, omit synthetic slots and portable inventories.
      const totals = (items) => {
        const counts = {}
        for (const it of items) counts[it.id] = (counts[it.id] ?? 0) + it.count
        return counts
      }
      if (!pair) {
        // A piston can remove a saved box and a dispenser can put a new
        // box at the same coordinates, with a different simulation index.
        const finalAt = new Map(
          live.filter((c) => !c.hidden && c.stock).map((c) => [c.pos.join(), c.stock.items]),
        )
        const stock = Object.fromEntries(
          cells.flatMap((c) =>
            !c.hidden && c.stock
              ? [
                  [
                    c.pos.join(),
                    {
                      before: totals(c.stock.items),
                      after: totals(finalAt.get(c.pos.join()) ?? []),
                    },
                  ],
                ]
              : [],
          ),
        )
        const entities = [...core.sim.world.bodies.values()]
        if (packing) {
          const dirt = packing.paneTick + 6
          const delivery = packing.storeTick - 10
          assert.deepEqual(packing.routing, [
            [dirt, '35,19,22', [['minecraft:dirt', 1]]],
            [dirt + 2, '35,19,22', []],
            [delivery, '35,8,14', [['minecraft:shulker_box', 1]]],
            [delivery + 10, '35,8,14', []],
          ])
          assert.equal(packing.wallTick, delivery + 4)
          assert.ok(finalAt.get('36,8,14')?.length)
          const start = packing.emptyBox[0][0]
          assert.deepEqual(packing.emptyBox, [
            [start, []],
            [start + 10, [['minecraft:shulker_box', 1]]],
          ])
          assert.deepEqual(
            packing.crafts.slice().sort(),
            [
              [start + 10, '4,12,12'],
              [start + 10, '5,13,12'],
              [start + 20, '4,12,12'],
              [start + 20, '4,13,12'],
            ].sort(),
          )
          for (const p of ['4,12,12', '4,13,12', '5,13,12', '5,14,12'])
            assert.deepEqual(stock[p].after, stock[p].before)
          for (const [p, id] of [
            ['3,13,13', 'minecraft:oak_log'],
            ['4,14,13', 'minecraft:shulker_shell'],
          ])
            assert.equal(stock[p].before[id] - stock[p].after[id], 2)
          assert.equal(stock['40,9,32'].after['minecraft:lava_bucket'], 1)
          assert.deepEqual(
            packing.lava.map(({ pos, removed }) => [pos, removed]),
            [
              ['41,18,34', false],
              ['41,18,34', true],
              ['42,15,34', false],
              ['42,15,34', true],
            ],
          )
          for (const k of [0, 2]) assert.equal(packing.lava[k + 1].tick - packing.lava[k].tick, 4)
          assert.ok(packing.broken > 0)
          assert.equal(packing.replaced - packing.broken, 4)
          assert.ok(packing.waterlogged > packing.replaced)
          assert.equal(stock['10,17,10'].after['minecraft:dirt'], 1620)
          assert.equal(stock['34,21,20'].after['minecraft:bucket'], 1)
        }
        const loose = totals(entities.flatMap((b) => (b.item ? [b.item] : [])))
        const vehicles = entities
          .filter((b) => b.boat || b.cart)
          .map((b) => ({
            id: b.id,
            pos: b.pos.map((x) => +x.toFixed(3)),
            state: b.state,
            items: totals(b.cargo ?? []),
          }))
        // The only carts left in the Java reference are the input's own empty
        // carts. Lost stacks are still counted even after crossing the floor.
        const carts = vehicles.filter((b) => b.id.endsWith('minecart'))
        assert.equal(carts.length, name.startsWith('MIS006') ? 2 : 3)
        assert.ok(carts.every((b) => !Object.keys(b.items).length))
        assert.ok(Object.values(loose).reduce((sum, n) => sum + n, 0) <= 1)
        writeFileSync(
          'test-output/' + name.slice(0, 6) + '-end-stock.json',
          JSON.stringify({
            tick: record.end,
            stock,
            loose,
            vehicles,
            endBoxes: Object.fromEntries(
              live
                .filter((c) => !c.hidden && c.stock && c.id.endsWith('shulker_box'))
                .map((c) => [c.pos.join(), totals(c.stock.items)]),
            ),
          }),
        )
      }
      const out =
        'test-output/' + name.slice(0, 6) + (pair ? '-pair-' : '-14boxes-') + lensVersion + '.lens'
      writeFileSync(out, bytes)
      await page.locator('input[type=file]').first().setInputFiles(out)
      await idle()
      for (const s of snapshots) {
        if (s.tick !== 600) {
          await page.getByLabel('目标游戏刻').fill(String(s.tick))
          await page.getByRole('button', { name: '跳转', exact: true }).click()
        }
        await page.waitForFunction(
          (tick) =>
            document.querySelector('[data-clock]')?.textContent === tick + ' gt' &&
            document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
          s.tick,
        )
        assert.deepEqual(
          (await page.locator('[data-flow] strong').allTextContents()).map(Number),
          s.flow,
        )
        assert.deepEqual(await page.locator('.transport .simWarning').allTextContents(), [])
        assert.deepEqual(
          await page
            .locator('[data-review]')
            .evaluateAll((nodes) => nodes.map((n) => n.dataset.review)),
          s.reviews.map((r) => r.kind),
        )
        for (const r of s.reviews) {
          const message = await page.locator('[data-review="' + r.kind + '"] strong').textContent()
          assert.ok(message.endsWith(' · ' + r.count + ' 次'))
        }
        assert.equal(
          await page.locator('[data-portal-boats="' + s.portalBoats + '"]').count(),
          s.portalBoats ? 1 : 0,
        )
        assert.ok((await page.locator('[data-placed]').textContent()).includes(String(s.placed)))
        assert.deepEqual(
          await page.locator('[data-crafted]').allTextContents(),
          s.crafted ? ['合成器已完成 ' + s.crafted + ' 次合成。'] : [],
        )
        assert.deepEqual(errors, [])
      }
      console.log(
        basename(out),
        reached.length,
        placements.map((p) => p.tick),
        delivered,
      )
      results.push({
        name,
        record: basename(out),
        pair,
        reached,
        placements,
        empty,
        delivered,
        packing,
        snapshots,
      })
    }
  writeFileSync('test-output/final-boxes.json', JSON.stringify({ lensVersion, results }, null, 2))
} finally {
  await browser.close()
}
