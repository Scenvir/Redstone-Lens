import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { Pack, resourceFiles } from '../src/assets.ts'

const texture = 'assets/minecraft/textures/block/stone.png'
const lang = 'assets/minecraft/lang/zh_cn.json'
const json = (v) => strToU8(JSON.stringify(v))
const data = Uint8Array.of(1, 2, 3)
test('packs resolve one wrapper, prefer root assets and reject ambiguous siblings', () => {
  const wrapped = zipSync({
    ['Textures/' + texture]: data,
    'Textures/pack.mcmeta': json({}),
    ['__MACOSX/' + texture]: data,
  })
  assert.deepEqual(resourceFiles(wrapped), { [texture]: data })
  assert.deepEqual(
    resourceFiles(zipSync({ [texture]: data, ['other/' + texture]: Uint8Array.of(5) })),
    { [texture]: data },
  )
  assert.deepEqual(
    resourceFiles(zipSync({ 'pack.mcmeta': json({}), ['overlay/' + texture]: data })),
    {},
  )
  assert.throws(
    () => resourceFiles(zipSync({ ['a/' + texture]: data, ['b/' + texture]: data })),
    /多个资源包/,
  )
})
test('wrapped resources have the same file limits and filtering as base resources', () => {
  assert.deepEqual(
    resourceFiles(
      zipSync({
        ['../' + texture]: data,
        ['pack/../' + texture]: data,
        ['nested/other/' + texture]: data,
        ['pack\\' + texture]: data,
        'pack/java.class': data,
        'assets/changing/textures/block/stone.png': data,
        'assets/minecraft/textures/gui/icons.png': data,
      }),
    ),
    {},
  )
  assert.throws(
    () => resourceFiles(zipSync({ ['wrapper/' + texture]: new Uint8Array(4194305) })),
    /安全上限/,
  )
})
test('layering keeps the base version and language keys and rejects unsupported packs', () => {
  const previous = globalThis.document
  globalThis.document = { createElement: () => ({}) }
  try {
    const base = new Pack(
      'base',
      zipSync({
        'assets/minecraft/blockstates/stone.json': json({}),
        [lang]: json({ stone: '石头', glass: '玻璃' }),
        'version.json': json({ world_version: 4189 }),
        [texture]: data,
      }),
    )
    const pack = new Pack(
      'combined',
      zipSync({
        'version.json': json({ world_version: 55 }),
        [lang]: json({ stone: '岩石' }),
        [texture]: Uint8Array.of(7),
      }),
      base,
    )
    assert.equal(pack.version, 4189)
    assert.deepEqual(pack.lang, { stone: '岩石', glass: '玻璃' })
    assert.equal(base.lang.stone, '石头')
    assert.equal(pack.overlayFiles, 2)
    assert.deepEqual(base.files[texture], data)
    const restored = new Pack('restored', zipSync(pack.files))
    assert.deepEqual(restored.lang, pack.lang)
    assert.deepEqual(restored.files[texture], Uint8Array.of(7))
    assert.throws(
      () => new Pack('bad', zipSync({ 'optifine/extra.png': data }), base),
      /没有可用的材质数据/,
    )
    assert.throws(() => new Pack('partial', zipSync({ [texture]: data })), /叠加资源包 ZIP/)
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
})
