// Compile only unambiguous no-tool drops with explosion decay disabled.
// Unknown conditions are deliberately left out. An empty string means no item.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'
import assert from 'node:assert/strict'
const dest = new URL('../src/drop-data.json', import.meta.url)
const list = (x) => (Array.isArray(x) ? x : x ? [x] : [])
const id = (s) => s?.replace(/^minecraft:/, '')
const kind = (c) => id(typeof c === 'string' ? c : (c.type ?? c.condition ?? c.function))
const conditions = (e) => list(e.conditions ?? e.condition)
const modifiers = (e) => list(e.functions ?? e.modifier)
function enabled(e) {
  for (const c of conditions(e)) {
    switch (kind(c)) {
      case 'survives_explosion':
        break
      case 'tool/can_silk_touch':
      case 'tool/is_shears':
        return false
      case 'match_tool':
        if (c.predicate) return false
      default:
        return
    }
  }
  return true
}
function entry(e, block) {
  const active = enabled(e)
  if (active !== true) return active === false ? '' : undefined
  if (kind(e) === 'alternatives' && !modifiers(e).length) {
    if (block === 'gravel' && e.children.length === 2) {
      const [first, next] = e.children
      const [bonus] = conditions(first)
      if (
        first.name === 'minecraft:flint' &&
        next.name === 'minecraft:gravel' &&
        conditions(first).length === 1 &&
        kind(bonus) === 'table_bonus' &&
        !conditions(next).length &&
        !modifiers(first).length &&
        !modifiers(next).length &&
        Number.isFinite(bonus.chances[0])
      )
        return 'gravel:flint:' + bonus.chances[0]
    }
    for (const child of e.children) {
      const item = entry(child, block)
      if (item !== '') return item
    }
    return ''
  }
  if (kind(e) !== 'item') return
  let suffix = ''
  for (const m of modifiers(e)) {
    if (['explosion_decay', 'apply_bonus'].includes(kind(m))) continue
    if (kind(m) === 'copy_components' && m.include?.every((i) => i === 'minecraft:custom_name'))
      continue
    if (kind(m) !== 'set_count' || m.add || suffix) return
    const cond = conditions(m)
    if (cond.length) {
      if (
        !block.endsWith('_slab') ||
        m.count !== 2 ||
        cond.length !== 1 ||
        (cond[0].state ?? cond[0].properties)?.type !== 'double'
      )
        return
      suffix = ':slab'
    } else if (Number.isInteger(m.count)) suffix = ':' + m.count
    else if (
      kind(m.count) === 'uniform' &&
      Number.isInteger(m.count.min) &&
      Number.isInteger(m.count.max)
    )
      suffix = ':' + m.count.min + ':' + m.count.max
    else return
  }
  return id(e.name) + suffix
}
function compile(block, t) {
  if (t.pools?.length !== 1 || modifiers(t).length) return
  const [p] = t.pools
  if (p.rolls !== 1 || p.entries?.length !== 1 || modifiers(p).length) return
  const ok = enabled(p)
  return ok === true ? entry(p.entries[0], block) : ok === false ? '' : undefined
}
const files = process.argv.slice(2).filter((f) => f !== '--check')
assert(files.length)
const releases = new Map()
let existing = {}
if (existsSync(dest))
  for (const { version, name, changes } of JSON.parse(readFileSync(dest))) {
    existing = { ...existing }
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete existing[key]
      else existing[key] = value
    }
    releases.set(version, { version, name, rules: existing })
  }
for (const file of files) {
  const pattern = /^data\/minecraft\/loot_tables?\/blocks\/(\w+)\.json$/
  const z = unzipSync(readFileSync(file), {
    filter: ({ name }) => name === 'version.json' || pattern.test(name),
  })
  const { world_version: version, id: name } = JSON.parse(strFromU8(z['version.json']))
  const rules = {
    fire: '',
    soul_fire: '',
    piston_head: '',
    snow: '',
    water: '',
    lava: '',
    bubble_column: '',
  }
  for (const [path, bytes] of Object.entries(z)) {
    const block = pattern.exec(path)?.[1]
    if (!block) continue
    const result = compile(block, JSON.parse(strFromU8(bytes)))
    if (result !== undefined) rules[block] = result
  }
  for (const torch of ['torch', 'redstone_torch', 'soul_torch', 'copper_torch'])
    if (rules[torch]) rules[torch.replace('torch', 'wall_torch')] = rules[torch]
  assert.equal(rules.redstone_wire, 'redstone')
  assert.equal(rules.stone, 'cobblestone')
  assert.equal(rules.glass, '')
  assert.equal(rules.gravel, 'gravel:flint:0.1')
  assert.equal(rules.oak_slab, 'oak_slab:slab')
  console.log(name, Object.keys(rules).length)
  releases.set(version, { version, name, rules })
}
let prev = {}
const rows = [...releases.values()]
  .sort((a, b) => a.version - b.version)
  .map(({ version, name, rules }) => {
    const changes = {}
    for (const key of [...new Set([...Object.keys(prev), ...Object.keys(rules)])].sort())
      if (rules[key] !== prev[key]) changes[key] = rules[key] ?? null
    prev = rules
    return { version, name, changes }
  })
const known = JSON.parse(readFileSync(new URL('../src/vanilla-data.json', import.meta.url))).map(
  (r) => r.version,
)
for (const row of rows) assert(known.includes(row.version), 'Import vanilla-data first')
if (process.argv.includes('--check'))
  assert.deepEqual(
    rows.map((r) => r.version),
    known,
  )
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(dest)), rows)
else writeFileSync(dest, JSON.stringify(rows, null, 2) + '\n')
