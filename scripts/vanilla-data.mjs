// Read only local Java Edition clients. Store mechanics, never assets or paths.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'
import assert from 'node:assert/strict'

// These default item components live in Java code, not recipe JSON.
// Apply the measured values only to item IDs present in that release.
const defaults = JSON.parse(
  readFileSync(new URL('./vanilla-defaults.json', import.meta.url), 'utf8'),
)
const destination = new URL('../src/vanilla-data.json', import.meta.url)
const args = process.argv.slice(2)
const check = args.includes('--check')
const jars = args.filter((p) => p !== '--check')
assert(jars.length, 'Pass one or more local vanilla client JARs')
const prior = existsSync(destination) ? readFileSync(destination, 'utf8') : '[]'
const releases = new Map()
let state = {}
for (const { version, name, changes } of JSON.parse(prior)) {
  state = { ...state }
  for (const [key, val] of Object.entries(changes)) {
    if (val === null) delete state[key]
    else state[key] = val
  }
  releases.set(version, { name, state })
}
const strip = (id) => id.replace(/^minecraft:/, '')
for (const jar of jars) {
  const items = new Set()
  const z = unzipSync(readFileSync(jar), {
    filter: ({ name }) => {
      const match = name.match(/^assets\/minecraft\/(?:models\/item|items)\/([a-z0-9_]+)\.json$/)
      if (match) items.add(match[1])
      return (
        name === 'version.json' ||
        /^data\/minecraft\/(jukebox_song|recipes?|tags\/(items?|blocks?))\/.*\.json$/.test(name)
      )
    },
  })
  function read(k) {
    assert(z[k], 'Missing ' + k)
    return JSON.parse(strFromU8(z[k]))
  }
  const { world_version: version, id: name } = read('version.json')
  assert(Number.isSafeInteger(version) && version >= 3465 && typeof name === 'string')
  const data = {}
  for (const category of ['fuel', 'compost'])
    for (const [value, ids] of Object.entries(defaults[category]))
      for (const id of ids) {
        if (items.has(id)) data[category + ':' + id] = Number(value)
        else assert(version !== defaults.version, 'Missing item ' + id)
      }
  if (version === 3465) data['compost:grass'] = 30
  for (const id of defaults.fireproof)
    if (items.has(id)) data['fireproof:' + id] = true
  function expand(val, depth = 0) {
    assert(depth < 32, 'Cyclic item tag')
    if (Array.isArray(val)) return val.flatMap((v) => expand(v, depth))
    if (typeof val === 'object') return expand(val.item ?? '#' + val.tag, depth)
    if (!val.startsWith('#')) return [strip(val)]
    const path = strip(val.slice(1)) + '.json'
    const tag = read(
      ['item', 'items'].map((d) => 'data/minecraft/tags/' + d + '/' + path).find((k) => z[k]),
    )
    return expand(tag.values, depth + 1)
  }
  for (const k of Object.keys(z)) {
    const song = k.match(/^data\/minecraft\/jukebox_song\/([a-z0-9_]+)\.json$/)
    if (song) {
      const { length_in_seconds: seconds, comparator_output: signal } = read(k)
      assert(
        Number.isFinite(seconds) &&
          seconds > 0 &&
          Number.isInteger(signal) &&
          signal >= 0 &&
          signal <= 15,
        k,
      )
      data['disc:' + song[1]] = [Math.ceil(Math.fround(Math.fround(seconds) * 20)), signal]
    } else if (/^data\/minecraft\/recipes?\//.test(k)) {
      const r = read(k)
      if (!['minecraft:blasting', 'minecraft:smoking', 'minecraft:smelting'].includes(r.type))
        continue
      const output = r.result.id ?? r.result
      assert(typeof output === 'string' && (r.result.count ?? 1) === 1 && !r.result.components, k)
      const fast = r.type !== 'minecraft:smelting'
      const ticks = (r.cookingtime ?? (fast ? 100 : 200)) / (fast && version >= 5023 ? 2 : 1)
      assert.equal(ticks, fast ? 100 : 200, 'Check cooking speed for ' + k)
      for (const item of expand(r.ingredient)) {
        const key = strip(r.type) + ':' + item
        assert(!data[key] || data[key] === strip(output), k)
        data[key] = strip(output)
      }
    }
  }
  // 1.20.1 predates data-driven songs. Its disc tag determines membership.
  if (version === 3465) {
    const reference = releases.get(3955)?.state
    assert(reference, 'Import 1.21.1 before 1.20.1 for legacy song metadata')
    for (const id of expand('#minecraft:music_discs')) {
      const key = 'disc:' + id.replace(/^music_disc_/, '')
      assert(reference[key], key)
      data[key] = reference[key]
    }
  }
  const blockTags = version === 3465 ? 'data/minecraft/tags/blocks/' : 'data/minecraft/tags/block/'
  function blocks(id, depth = 0) {
    assert(depth < 32, 'Cyclic block tag')
    return read(blockTags + id + '.json').values.flatMap((entry) =>
      entry.startsWith('#') ? blocks(strip(entry.slice(1)), depth + 1) : [strip(entry)],
    )
  }
  const support = z[blockTags + 'prevents_nearby_leaf_decay.json']
    ? 'prevents_nearby_leaf_decay'
    : 'logs'
  for (const id of blocks(support)) data['leafSupport:' + id] = true
  for (const id of blocks('leaves')) data['leaves:' + id] = true
  const playlist = 'data/minecraft/tags/block/jukebox_containers.json'
  if (z[playlist])
    for (const id of read(playlist).values) {
      assert(typeof id === 'string' && id.startsWith('minecraft:'), playlist)
      data['playlist:' + strip(id)] = true
    }
  const keys = Object.keys(data)
  for (const prefix of ['disc', 'smelting', 'smoking', 'blasting', 'fuel', 'compost'])
    assert(
      keys.some((k) => k.startsWith(prefix + ':')),
      name + ' missing ' + prefix,
    )
  console.log(
    name,
    version,
    keys.filter((k) => k.startsWith('disc:')).length,
    'songs,',
    keys.filter((k) => k.includes('ing:')).length,
    'cooking inputs',
  )
  releases.set(version, { name, state: data })
}
let previous = {}
const rows = []
for (const [version, { name, state }] of [...releases].sort(([a], [b]) => a - b)) {
  const changes = {}
  for (const k of [...new Set([...Object.keys(previous), ...Object.keys(state)])].sort())
    if (JSON.stringify(previous[k]) !== JSON.stringify(state[k])) changes[k] = state[k] ?? null
  rows.push({ version, name, changes })
  previous = state
}
const next = JSON.stringify(rows, null, 2) + '\n'
if (check)
  assert.equal(next, prior.replaceAll('\r\n', '\n'), 'Version table differs from local JARs')
else writeFileSync(destination, next)
