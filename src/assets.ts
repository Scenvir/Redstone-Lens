import { unzipSync } from 'fflate'
import { simple, type Part, type Props } from './litematic.ts'

export type Files = Record<string, Uint8Array>
export interface Shape {
  model: any
  x: number
  y: number
}
export type UV = [number, number, number, number]
const root = 'assets/minecraft/'
const decoder = new TextDecoder()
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
export class Pack {
  files: Files
  title: string
  cache = new Map<string, any>()
  models = new Map<string, any>()
  shapes = new Map<string, Shape[]>()
  images = new Map<string, UV>()
  icons = new Map<string, string>()
  atlas = document.createElement('canvas')
  lang: Record<string, string> = {}
  version = 0
  icons2d = new Map<string, ImageBitmap>()
  constructor(title: string, raw: Uint8Array | Files, base?: Pack) {
    this.title = title
    let size = 0,
      count = 0
    if (raw instanceof Uint8Array) {
      if (raw.length > 160 * 1024 * 1024) throw Error('资源文件过大')
      this.files = unzipSync(raw, {
        filter: (f) => {
          if (f.name.includes('..') || f.name.includes('\\') || f.name.includes('\0')) return false
          if (
            f.name !== 'version.json' &&
            !/^assets\/minecraft\/(blockstates\/.*\.json|models\/block\/.*\.json|textures\/(block|item|entity\/armorstand|entity\/minecart|entity\/boat|entity\/chest_boat)\/.*\.png|lang\/zh_cn\.json)$/.test(
              f.name,
            )
          )
            return false
          size += f.originalSize
          if (f.originalSize > 4194304 || size > 110 * 1024 * 1024 || ++count > 30000)
            throw Error('材质或模型数据超过安全上限')
          return true
        },
      })
    } else this.files = raw
    if (base) {
      if (!Object.keys(this.files).some((p) => p.startsWith(root))) throw Error('没有可用的材质数据')
      this.files = { ...base.files, ...this.files }
    }
    if (this.files['version.json'])
      this.version = Number(JSON.parse(decoder.decode(this.files['version.json'])).world_version) || 0
    if (!this.files[root + 'blockstates/stone.json'])
      throw Error('未找到原版模型，请选择 Java 版客户端 JAR 或完整资源包')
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
    const result = {
      elements: json.elements ?? parent?.elements ?? [],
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
    const key = simple(id)
    if (this.icons.has(key)) return this.icons.get(key)
    for (const path of [
      'item/' + key,
      'block/' + key,
      'block/' + key + '_side',
      'block/' + key + '_top',
    ]) {
      const png = this.files[root + 'textures/' + path + '.png']
      if (png && png.length < 150000 && validPng(png, 1048576)) {
        const url = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' }))
        this.icons.set(key, url)
        return url
      }
    }
  }
  dispose() {
    for (const url of this.icons.values()) URL.revokeObjectURL(url)
    for (const img of this.icons2d.values()) img.close()
  }
  async prepare(parts: Part[]) {
    const ids = new Set<string>()
    for (const part of parts) {
      for (const it of part.items) ids.add(simple(it.id))
      if (part.kind === 'entity') {
        ids.add(simple(part.nbt?.Item?.id ?? part.id))
        if (part.id === 'minecraft:armor_stand') ids.add('@armorstand/armorstand')
        if (part.id.includes('minecart')) ids.add('@minecart/minecart')
        if (part.id.endsWith('_boat')) ids.add('@boat/' + simple(part.id).replace(/(_chest)?_boat$/, ''))
      }
    }
    for (const id of ids) {
      if (this.icons2d.has(id) || this.icons2d.size >= 512) continue
      const paths = id.startsWith('@')
        ? ['entity/' + id.slice(1)]
        : ['item/' + id, 'block/' + id, 'block/' + id + '_side', 'block/' + id + '_top']
      for (const path of paths) {
        const data = this.files[root + 'textures/' + path + '.png']
        if (!data || !validPng(data, 1048576)) continue
        try {
          const icon = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }), {
            resizeWidth: 64,
            resizeHeight: 64,
            resizeQuality: 'pixelated',
          })
          this.icons2d.set(id, icon)
          break
        } catch {}
      }
    }
    const paths = new Set<string>()
    const seen = new Set<string>()
    for (const p of parts) {
      const key = p.id + JSON.stringify(p.state)
      if (p.kind === 'entity' || seen.has(key)) continue
      seen.add(key)
      for (const { model } of this.shape(p))
        for (const e of model.elements)
          for (const face of Object.values<any>(e.faces ?? {}))
            paths.add(this.texture(model, face.texture))
    }
    for (const id of ids) if (id.startsWith('@')) paths.add(id)
    const ctx = this.atlas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    for (const path of paths) {
      if (this.images.has(path) || this.images.size >= 3600) continue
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
        const index = this.images.size,
          x = (index % 60) * 34 + 1,
          y = Math.floor(index / 60) * 34 + 1
        ctx.drawImage(img, 0, 0, img.width, Math.min(img.width, img.height), x, y, 32, 32)
        img.close()
        this.images.set(path, [x, y, 32, 32])
      } catch {}
    }
  }
}
