import { SurfaceAtlas, filteredCutout, glassBlock } from './surfaces.ts'
import { chestModel } from './chest.ts'
import { itemId } from './catalog.ts'
import { boatTexture } from './entity-model.ts'
import { unzipSync } from 'fflate'
import { simple, type Part, type Props } from './litematic.ts'
import { resultOf } from './furnace.ts'
import { dropRules } from './drop-rules.ts'
import { gravityBlock, powder } from './gravity.ts'
import { hasWater } from './water.ts'

export type Files = Record<string, Uint8Array>
export interface Shape {
  model: any
  x: number
  y: number
}
export type UV = [number, number, number, number]
// Normalized face rectangles are shared by the inventory and scene labels.
export function iconRegion(path?: string): UV | undefined {
  if (!path?.startsWith('entity/') || path.includes('decorated_pot')) return
  if (path.startsWith('entity/chest/')) return [14 / 64, 33 / 64, 14 / 64, 10 / 64]
  if (path.startsWith('entity/copper_golem/')) return [7 / 64, 7 / 64, 10 / 64, 10 / 64]
  if (path.includes('piglin')) return [8 / 64, 8 / 64, 10 / 64, 8 / 64]
  const h = path.startsWith('entity/skeleton/') || path.startsWith('entity/creeper/') ? 32 : 64
  return [8 / 64, 8 / h, 8 / 64, 8 / h]
}
const root = 'assets/minecraft/'
const decoder = new TextDecoder()
// Some downloads wrap the entire pack in one directory. Never combine sibling
// packs or apply version-specific overlay directories from a root-level pack.
export function resourceFiles(raw: Uint8Array, overlay = false): Files {
  if (raw.length > 160 * 1024 * 1024) throw Error('资源文件过大')
  let size = 0,
    count = 0
  const roots = new Set<string>()
  const files = unzipSync(raw, {
    filter: (f) => {
      const name = f.name
      if (
        name.includes('..') ||
        name.includes('\\') ||
        name.includes('\0') ||
        name.startsWith('/') ||
        name.startsWith('__MACOSX/')
      )
        return false
      const prefix = name.startsWith(root) ? '' : name.slice(0, name.indexOf('/') + 1)
      const path = name.slice(prefix.length)
      if (path === 'pack.mcmeta') roots.add(prefix)
      if (
        !(path === 'version.json' && !overlay) &&
        path !== root + 'textures/entity/minecart.png' &&
        !/^assets\/minecraft\/(blockstates\/.*\.json|models\/(block|item)\/.*\.json|items\/.*\.json|textures\/(block|item|entity\/armorstand|entity\/minecart|entity\/boat|entity\/chest_boat|entity\/decorated_pot|entity\/chest|entity\/creeper|entity\/skeleton|entity\/zombie|entity\/piglin|entity\/player\/wide|entity\/copper_golem)\/.*\.png|lang\/zh_cn\.json)$/.test(
          path,
        )
      )
        return false
      if (path.startsWith(root)) roots.add(prefix)
      size += f.originalSize
      if (f.originalSize > 4194304 || size > 110 * 1024 * 1024 || ++count > 30000)
        throw Error('材质或模型数据超过安全上限')
      return true
    },
  })
  if (!roots.has('') && roots.size > 1) throw Error('ZIP 内有多个资源包，请一次选择一个包。')
  const prefix = roots.has('') ? '' : ([...roots][0] ?? '')
  const result: Files = {}
  for (const [name, data] of Object.entries(files)) {
    if (!name.startsWith(prefix)) continue
    const path = name.slice(prefix.length)
    if (path.startsWith(root) || path === 'version.json') result[path] = data
  }
  return result
}
// Validate the same PNG header before decoding both scene textures and sidebar icons.
export function validPng(data: Uint8Array, pixels: number) {
  if (data.length < 33) return false
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const w = header.getUint32(16),
    h = header.getUint32(20)
  return (
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(8) === 13 &&
    header.getUint32(12) === 0x49484452 &&
    w > 0 &&
    h > 0 &&
    w <= 16384 &&
    h <= 16384 &&
    w * h <= pixels
  )
}
const match = (s: Props, c: any): boolean =>
  Object.entries<any>(c).every(([k, v]) =>
    k === 'OR'
      ? v.some((test: any) => match(s, test))
      : k === 'AND'
        ? v.every((test: any) => match(s, test))
        : String(v).split('|').includes(s[k]),
  )
const clean = (t: string) => simple(t).replace(/^block\//, '')

// A furnace can create an item that is absent from the saved inventories.
// Keep the original icons first when the bitmap cache is close to capacity.
export function sceneIcons(parts: Part[], simulation: boolean, dropVersion?: number) {
  const ids = new Set<string>()
  const products = new Set<string>()
  const furnaces =
    simulation &&
    parts.some((p) =>
      ['minecraft:furnace', 'minecraft:blast_furnace', 'minecraft:smoker'].includes(p.id),
    )
  const add = (item: { id: string }) => {
    ids.add(simple(item.id))
    if (!furnaces) return
    const output = resultOf(item)
    if (output) products.add(simple(output))
    if (item.id === 'minecraft:lava_bucket') products.add('bucket')
    if (item.id === 'minecraft:wet_sponge') products.add('water_bucket')
  }
  for (const part of parts) {
    for (const it of part.items) add(it)
    if (part.kind === 'entity') {
      add(part.nbt?.Item?.id != null ? part.nbt.Item : part)
      if (part.id === 'minecraft:armor_stand') ids.add('@armorstand/armorstand')
      if (part.id.includes('minecart')) ids.add('@minecart/minecart')
      const boat = boatTexture(part)
      if (boat) ids.add(boat)
    }
  }
  for (const id of products) ids.add(id)
  // An exploded stone may be the only source of cobblestone in the scene.
  // Read the projection's loot rules, independent of the selected texture pack.
  if (simulation && dropVersion !== undefined) {
    const table = dropRules(dropVersion)
    const types = new Set<string>()
    for (const p of parts) if (p.kind === 'block') types.add(simple(p.id))
    for (const id of types) {
      const rule = table.get(id)
      if (rule) {
        const [item, alternate] = rule.split(':')
        ids.add(item)
        if (alternate === 'flint') ids.add('flint')
      }
      if (gravityBlock(id) || id.endsWith('shulker_box')) ids.add(id)
      if (powder(id)) ids.add(id.slice(0, -7))
    }
  }
  return ids
}

export class Pack {
  files: Files
  title: string
  cache = new Map<string, any>()
  models = new Map<string, any>()
  shapes = new Map<string, Shape[]>()
  images = new Map<string, UV>()
  itemIds: string[] = []
  private sheets = 0
  private chestSheets = 0
  private iconPaths = new Map<string, string>()
  icons = new Map<string, string>()
  atlas = document.createElement('canvas')
  surfaces?: SurfaceAtlas | null
  lang: Record<string, string> = {}
  version = 0
  icons2d = new Map<string, ImageBitmap>()
  overlayFiles = 0
  constructor(title: string, raw: Uint8Array | Files, base?: Pack) {
    this.title = title
    this.files = raw instanceof Uint8Array ? resourceFiles(raw, !!base) : raw
    // Normalize before layering so the older path can override a modern base.
    const cart = root + 'textures/entity/minecart'
    if (this.files[cart + '.png'] && !this.files[cart + '/minecart.png']) {
      this.files[cart + '/minecart.png'] = this.files[cart + '.png']
      delete this.files[cart + '.png']
    }
    const stand = root + 'textures/entity/armorstand/'
    if (this.files[stand + 'wood.png'] && !this.files[stand + 'armorstand.png']) {
      this.files[stand + 'armorstand.png'] = this.files[stand + 'wood.png']
      delete this.files[stand + 'wood.png']
    }
    if (base) {
      this.overlayFiles = Object.keys(this.files).filter((p) => p.startsWith(root)).length
      if (!this.overlayFiles)
        throw Error(
          '没有可用的材质数据。请选择含 assets/minecraft 下的方块、物品、受支持的实体贴图或中文语言文件的 ZIP。',
        )
      this.files = { ...base.files, ...this.files }
      const lang = root + 'lang/zh_cn.json'
      if (base.files[lang] && this.files[lang] !== base.files[lang]) {
        const overrides = JSON.parse(decoder.decode(this.files[lang]))
        this.files[lang] = new TextEncoder().encode(JSON.stringify({ ...base.lang, ...overrides }))
      }
      // Remembered combinations must fit the same limits when opened again.
      const combined = Object.values(this.files)
      if (
        combined.length > 30000 ||
        combined.reduce((n, f) => n + f.byteLength, 0) > 110 * 1024 * 1024 ||
        this.files[lang]?.byteLength > 4194304
      )
        throw Error('叠加后材质或模型数据超过安全上限')
    }
    const paths = Object.keys(this.files)
    for (const folder of ['items/', 'models/item/', 'blockstates/']) {
      const prefix = root + folder
      this.itemIds = paths
        .filter((p) => p.startsWith(prefix) && /^[a-z0-9_]+\.json$/.test(p.slice(prefix.length)))
        .map((p) => p.slice(prefix.length, -5))
        .filter(
          (id) =>
            ![
              'air',
              'cave_air',
              'void_air',
              'moving_piston',
              'piston_head',
              'water',
              'lava',
              'redstone_wire',
            ].includes(id),
        )
        .sort()
      if (this.itemIds.length) break
    }
    if (this.files['version.json'])
      this.version =
        Number(JSON.parse(decoder.decode(this.files['version.json'])).world_version) || 0
    if (!this.files[root + 'blockstates/stone.json'])
      throw Error(
        '未找到原版模型。请先导入 Java 版客户端 JAR，再用「叠加资源包 ZIP」加载局部材质。',
      )
    const lang = this.json('lang/zh_cn')
    if (lang)
      this.lang = Object.fromEntries(
        Object.entries(lang).filter(([, v]) => typeof v === 'string'),
      ) as Record<string, string>
    this.atlas.width = this.atlas.height = 2048
  }
  json(name: string) {
    if (this.cache.has(name)) return this.cache.get(name)
    const bytes = this.files[root + name + '.json']
    const data = bytes ? JSON.parse(decoder.decode(bytes)) : null
    this.cache.set(name, data)
    return data
  }
  model(name: string, depth = 0): any {
    if (depth > 16) return null
    if (this.models.has(name)) return this.models.get(name)
    const json = this.json('models/' + name)
    if (!json) return null
    const parent = json.parent ? this.model(simple(json.parent), depth + 1) : null
    const elements = json.elements ?? parent?.elements ?? []
    const result = {
      elements,
      // Spawners and vaults include a second, inside-out shell. Both shells
      // supply their own visible side even when their depths round together.
      innerFaces: elements.some((e: any) =>
        e.from?.some((v: number, axis: number) => v > e.to?.[axis]),
      ),
      textures: { ...parent?.textures, ...json.textures },
    }
    this.models.set(name, result)
    return result
  }
  shape(p: Part) {
    const id = simple(p.id)
    const key = id + JSON.stringify(p.state)
    const cached = this.shapes.get(key)
    if (cached) return cached
    const def = this.json('blockstates/' + id)
    const result: Shape[] = []
    const use = (v: any) => {
      const choice = Array.isArray(v) ? v[0] : v
      if (!choice?.model) return
      const model = this.model(simple(choice.model))
      if (model?.elements?.length) result.push({ model, x: choice.x ?? 0, y: choice.y ?? 0 })
    }
    if (def?.variants)
      for (const [when, v] of Object.entries(def.variants)) {
        if (!when || match(p.state, Object.fromEntries(when.split(',').map((s) => s.split('='))))) {
          use(v)
          break
        }
      }
    for (const c of def?.multipart ?? []) if (!c.when || match(p.state, c.when)) use(c.apply)
    this.shapes.set(key, result)
    return result
  }
  texture(model: any, ref: string) {
    for (let i = 0; i < 12 && typeof ref === 'string' && ref.startsWith('#'); i++) {
      const entry = model.textures[ref.slice(1)]
      ref = entry?.sprite ?? entry
    }
    return typeof ref === 'string' ? clean(ref) : ''
  }
  icon(id: string) {
    const key = simple(itemId(id))
    if (this.icons.has(key)) return this.icons.get(key)
    const path = this.iconPath(id)
    if (!path) return
    const data = this.files[root + 'textures/' + path + '.png']
    const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'image/png' }))
    this.icons.set(key, url)
    return url
  }
  iconPath(id: string) {
    const key = simple(itemId(id))
    if (this.iconPaths.has(key)) return this.iconPaths.get(key)
    const overrides: Record<string, string> = {
      player_head: 'entity/player/wide/steve',
      creeper_head: 'entity/creeper/creeper',
      piglin_head: 'entity/piglin/piglin',
      zombie_head: 'entity/zombie/zombie',
      skeleton_skull: 'entity/skeleton/skeleton',
      wither_skeleton_skull: 'entity/skeleton/wither_skeleton',
      decorated_pot: 'entity/decorated_pot/decorated_pot_side',
      light: 'item/light_15',
      test_block: 'block/test_block_log',
      sticky_piston: 'block/piston_top_sticky',
      piston: 'block/piston_top',
      observer: 'block/observer_front',
      dispenser: 'block/dispenser_front',
      dropper: 'block/dropper_front',
      furnace: 'block/furnace_front',
      stone_button: 'block/stone',
      stone_pressure_plate: 'block/stone',
      oak_pressure_plate: 'block/oak_planks',
      chest: 'entity/chest/normal',
      trapped_chest: 'entity/chest/trapped',
      ender_chest: 'entity/chest/ender',
      shulker_box: 'block/shulker_box',
      tripwire_hook: 'block/tripwire_hook',
      tnt: 'block/tnt_side',
    }
    const metal = /^(?:waxed_)?(?:(exposed|weathered|oxidized)_)?copper_(golem_statue|chest)$/.exec(
      key,
    )
    const material = metal
      ? (metal[2] === 'chest' ? 'entity/chest/copper' : 'entity/copper_golem/copper_golem') +
        (metal[1] ? '_' + metal[1] : '')
      : ''
    const entry = this.json('items/' + key)?.model
    const model = this.model(typeof entry?.model === 'string' ? simple(entry.model) : 'item/' + key)
    const refs = [
      'layer0',
      'front',
      'platform',
      'all',
      'side',
      'top',
      'particle',
      'texture',
      'end',
      'wall',
      'cross',
      'bottom',
    ]
    const paths = refs.map((ref) => {
      const path = this.texture(model ?? { textures: {} }, '#' + ref)
      return path && (path.startsWith('item/') ? path : 'block/' + path)
    })
    for (const path of [
      'item/' + key,
      overrides[key],
      material,
      'item/' + key + '_00',
      'block/' + key + '_head_up',
      key.endsWith('_banner') ? 'block/' + key.slice(0, -7) + '_wool' : '',
      ...paths,
      'block/' + key,
      'block/' + key + '_side',
      'block/' + key + '_top',
    ]) {
      if (!path) continue
      const png = this.files[root + 'textures/' + path + '.png']
      if (png && png.length < 150000 && validPng(png, 1048576)) {
        this.iconPaths.set(key, path)
        return path
      }
    }
  }
  dispose() {
    for (const url of this.icons.values()) URL.revokeObjectURL(url)
    for (const img of this.icons2d.values()) img.close()
  }
  async prepare(parts: Part[], simulation = false, dropVersion?: number) {
    const ids = sceneIcons(parts, simulation, dropVersion)
    // Retire stale entries from other projections before a large simulation.
    if (simulation && this.icons2d.size + ids.size > 512)
      for (const [id, bitmap] of this.icons2d)
        if (!ids.has(id)) {
          bitmap.close()
          this.icons2d.delete(id)
        }
    for (const id of ids) {
      if (this.icons2d.has(id) || this.icons2d.size >= 512) continue
      if (id.startsWith('@')) continue
      const path = this.iconPath(id)
      if (!path) continue
      const data = this.files[root + 'textures/' + path + '.png']
      try {
        const image = new Blob([new Uint8Array(data)], { type: 'image/png' })
        const options: ImageBitmapOptions = {
          resizeWidth: 64,
          resizeHeight: 64,
          resizeQuality: 'pixelated',
        }
        const rect = iconRegion(path)
        const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
        const width = header.getUint32(16),
          height = header.getUint32(20)
        const icon = rect
          ? await createImageBitmap(
              image,
              Math.round(rect[0] * width),
              Math.round(rect[1] * height),
              Math.round(rect[2] * width),
              Math.round(rect[3] * height),
              options,
            )
          : await createImageBitmap(image, options)
        if (this.icons2d.has(id)) icon.close()
        else this.icons2d.set(id, icon)
      } catch {}
    }
    const paths = new Set<string>()
    const surfacePaths = new Set<string>()
    const seen = new Set<string>()
    for (const p of parts) {
      const key = p.id + JSON.stringify(p.state)
      if (p.kind === 'entity' || seen.has(key)) continue
      seen.add(key)
      const chest = chestModel(p)
      if (chest) paths.add(chest.texture)
      // The client renders fluids separately. Its water model only defines a particle.
      if (
        hasWater(simple(p.id), p) ||
        (simulation && (p.id === 'minecraft:dispenser' || p.state.waterlogged !== undefined))
      ) {
        paths.add('water_still')
        paths.add('water_flow')
      }
      const variants = [p]
      if (simulation) {
        const add = (props: Props) => variants.push({ ...p, state: { ...p.state, ...props } })
        const k = simple(p.id)
        if (powder(k)) variants.push({ ...p, id: p.id.slice(0, -7), state: {} })
        if (k === 'piston' || k === 'sticky_piston') {
          add({ extended: String(p.state.extended !== 'true') })
          variants.push({
            ...p,
            id: 'minecraft:piston_head',
            state: {
              type: k === 'piston' ? 'normal' : 'sticky',
              facing: p.state.facing,
              short: 'false',
            },
          })
        } else if (k === 'repeater') {
          for (const powered of ['true', 'false'])
            for (const locked of ['true', 'false'])
              for (const delay of ['1', '2', '3', '4']) add({ powered, locked, delay })
        } else if (k === 'comparator') {
          for (const powered of ['true', 'false'])
            for (const mode of ['compare', 'subtract']) add({ powered, mode })
        } else if (k.endsWith('copper_bulb')) {
          for (const powered of ['true', 'false'])
            for (const lit of ['true', 'false']) add({ powered, lit })
        } else if (k === 'scaffolding') {
          add({ bottom: String(p.state.bottom !== 'true') })
        } else if (k === 'composter') {
          add({ level: '1' })
          add({ level: '8' })
        } else if (k === 'redstone_wire') {
          // Restored connections can introduce line/vertical textures not
          // referenced by the saved all-dot state.
          add({ east: 'up', west: 'up', north: 'up', south: 'up' })
        } else if (k.endsWith('_fence_gate')) {
          add({ open: String(p.state.open !== 'true') })
        } else if (k.endsWith('_trapdoor')) {
          for (const powered of ['true', 'false']) add({ powered, open: powered })
        } else if ('lit' in p.state) add({ lit: String(p.state.lit !== 'true') })
        else if ('powered' in p.state) add({ powered: String(p.state.powered !== 'true') })
        else if ('triggered' in p.state) add({ triggered: String(p.state.triggered !== 'true') })
        else if ('power' in p.state) add({ power: p.state.power === '0' ? '15' : '0' })
      }
      const detail = filteredCutout(simple(p.id)) || glassBlock(simple(p.id))
      for (const variant of variants)
        for (const { model } of this.shape(variant))
          for (const e of model.elements)
            for (const face of Object.values<any>(e.faces ?? {})) {
              const texture = this.texture(model, face.texture)
              paths.add(texture)
              if (detail) surfacePaths.add(texture)
            }
    }
    for (const id of ids) if (id.startsWith('@')) paths.add(id)
    const ctx = this.atlas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    for (const path of paths) {
      // Reserve the lower atlas rows for full, non-square entity sheets.
      const cart = path === '@minecart/minecart'
      const chest = path.startsWith('@chest/')
      const sheet = path.startsWith('@') && !cart && !chest
      if (
        this.images.has(path) ||
        (chest
          ? this.chestSheets >= 30
          : sheet
            ? this.sheets >= 30
            : !cart && this.images.size >= 2940)
      )
        continue
      const data =
        this.files[
          root +
            'textures/' +
            (path.startsWith('@') ? 'entity/' + path.slice(1) : 'block/' + path) +
            '.png'
        ]
      if (!data || !validPng(data, 4194304)) continue
      try {
        const img = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }))
        // Rapid edits may have started another prepare() for this tile. Only
        // the first decoder to finish can allocate a slot in the atlas.
        if (this.images.has(path)) {
          img.close()
          continue
        }
        const index = this.images.size,
          x = chest
            ? this.chestSheets * 67 + 1
            : cart
              ? 1973
              : sheet
                ? (this.sheets % 15) * 132 + 1
                : (index % 60) * 34 + 1,
          y = chest
            ? 1668
            : cart
              ? 2007
              : sheet
                ? 1736 + Math.floor(this.sheets / 15) * 132
                : Math.floor(index / 60) * 34 + 1,
          width = chest
            ? 64
            : sheet
              ? path.startsWith('@armorstand/')
                ? 64
                : 128
              : cart
                ? 64
                : 32,
          height = chest ? 64 : sheet ? (path.startsWith('@chest_boat/') ? 128 : 64) : 32
        ctx.drawImage(
          img,
          0,
          0,
          img.width,
          cart || sheet || chest ? img.height : Math.min(img.width, img.height),
          x,
          y,
          width,
          height,
        )
        img.close()
        this.images.set(path, [x, y, width, height])
        if (chest) this.chestSheets++
        if (sheet) this.sheets++
      } catch {}
    }
    if (surfacePaths.size && this.surfaces !== null) {
      const tiles = [...surfacePaths]
        .map((name) => this.images.get(name))
        .filter((uv): uv is UV => !!uv)
      // An unusually large custom pack can always use its original textures.
      if (tiles.length && !(this.surfaces ??= new SurfaceAtlas()).add(this.atlas, tiles))
        this.surfaces = null
    }
  }
}
