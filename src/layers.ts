import * as T from 'three'
import { type Part, type Vec, simple } from './litematic'
import { center, included, type Filters } from './mesh'
import { color, isStorage, names, unpoweredDust } from './models'
import { output, directions, measure, known, equipment, type Network } from './inspection'
import type { Pack } from './assets'

const up = new T.Vector3(0, 1, 0)
function glyph(
  ctx: CanvasRenderingContext2D,
  id: string,
  x: number,
  y: number,
  size: number,
  pack?: Pack,
) {
  const k = simple(id)
  const image = pack?.icons2d.get(k)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 32, size / 32)
  ctx.imageSmoothingEnabled = false
  if (image) ctx.drawImage(image, 0, 0, 32, 32)
  else if (k === 'redstone_torch' || k === 'torch') {
    ctx.fillStyle = '#713f26'
    ctx.fillRect(13, 9, 7, 22)
    ctx.fillStyle = '#e6a658'
    ctx.fillRect(13, 10, 3, 19)
    ctx.fillStyle = '#e53139'
    ctx.fillRect(9, 2, 15, 12)
    ctx.fillStyle = '#fff48b'
    ctx.fillRect(12, 4, 8, 6)
  } else if (k === 'redstone') {
    ctx.fillStyle = '#a61224'
    ctx.beginPath()
    for (const [a, b] of [
      [1, 24],
      [8, 17],
      [13, 14],
      [17, 5],
      [24, 12],
      [24, 18],
      [31, 23],
      [19, 28],
    ])
      ctx.lineTo(a, b)
    ctx.fill()
    ctx.fillStyle = '#ff493e'
    ctx.fillRect(13, 15, 9, 6)
    ctx.fillRect(16, 9, 4, 8)
    ctx.fillRect(6, 22, 8, 3)
  } else {
    ctx.fillStyle = '#' + color(id).toString(16).padStart(6, '0')
    ctx.beginPath()
    if (k.endsWith('ingot'))
      for (const [a, b] of [
        [2, 16],
        [17, 5],
        [28, 8],
        [31, 17],
        [16, 27],
        [2, 23],
      ])
        ctx.lineTo(a, b)
    else if (k === 'diamond')
      for (const [a, b] of [
        [16, 1],
        [30, 15],
        [16, 31],
        [2, 15],
      ])
        ctx.lineTo(a, b)
    else ctx.roundRect(2, 2, 28, 28, 6)
    ctx.fill()
    ctx.fillStyle = '#ffffffaa'
    ctx.fillRect(12, 10, 9, 4)
    if (!k.endsWith('ingot') && k !== 'diamond') {
      ctx.fillStyle = '#20253b'
      ctx.font = 'bold 16px system-ui'
      ctx.textAlign = 'center'
      ctx.fillText((Object.hasOwn(names, k) ? names[k] : k).slice(0, 1), 16, 21)
    }
  }
  ctx.restore()
}
function card(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  return ctx
}
function backdrop(ctx: CanvasRenderingContext2D, bg: string) {
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.roundRect(2, 2, ctx.canvas.width - 4, ctx.canvas.height - 4, 16)
  ctx.fill()
  ctx.strokeStyle = '#ffffffaa'
  ctx.lineWidth = 3
  ctx.stroke()
}
function itemCard(p: Part, quantities: boolean, pack?: Pack) {
  const ctx = card(112, 112),
    m = new Map<string, number>()
  for (const it of p.items) m.set(it.id, (m.get(it.id) ?? 0) + it.count)
  const items = [...m]
  backdrop(ctx, '#141f36ed')
  if (!items.length) {
    ctx.fillStyle = '#d7e0fa'
    ctx.font = 'bold 56px system-ui'
    ctx.fillText(known(p) ? '□' : '?', 56, 56)
    return ctx
  }
  const d = items.length === 1 ? 94 : 49
  items.slice(0, 4).forEach(([id, n], i) => {
    const x = 7 + (i % 2) * 49,
      y = 7 + Math.floor(i / 2) * 49
    glyph(ctx, id, x, y, d, pack)
    if (quantities || (i === 3 && items.length > 4)) {
      ctx.textAlign = 'right'
      ctx.lineJoin = 'round'
      ctx.font = 'bold ' + (d === 94 ? 38 : 22) + 'px Segoe UI'
      const text = i === 3 && items.length > 4 ? '+' + (items.length - 3) : String(n)
      ctx.strokeStyle = '#11182e'
      ctx.lineWidth = 6
      ctx.strokeText(text, x + d, y + d * 0.83)
      ctx.fillStyle = 'white'
      ctx.fillText(text, x + d, y + d * 0.83)
    }
  })
  return ctx
}
function label(text: string, bg: string) {
  const c = card(128, 80)
  backdrop(c, bg)
  c.fillStyle = '#fff'
  c.font = 'bold 55px Segoe UI, sans-serif'
  c.fillText(text, 64, 40, 114)
  return c
}
function mapCanvas(c: HTMLCanvasElement) {
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.magFilter = T.NearestFilter
  return tex
}
export function addLayers(g: T.Group, parts: Part[], f: Filters, net: Network, pack?: Pack) {
  const textures = new Map<string, T.CanvasTexture>()
  const sprites: T.Sprite[] = []
  const texturedDrops = new Set<Part>()
  const followers = new Map<Part, () => void>()
  let marks = 0
  const sprite = (
    p: Part,
    pos: T.Vector3,
    key: string,
    make: () => CanvasRenderingContext2D,
    size: number,
    through = false,
  ) => {
    if (sprites.length >= 600) return
    let tex = textures.get(key)
    if (!tex) {
      tex = mapCanvas(make().canvas)
      textures.set(key, tex)
    }
    const s = new T.Sprite(
      new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: !through }),
    )
    s.scale.set(size, (size * tex.image.height) / tex.image.width, 1)
    s.position.copy(pos)
    s.renderOrder = through ? 9 : 4
    s.userData.owner = p
    s.userData.extent = [s.scale.x, s.scale.y]
    s.userData.storage = key.startsWith('[')
    g.add(s)
    sprites.push(s)
    return s
  }
  const line = (start: T.Vector3, dir: T.Vector3, len: number, c: number) => {
    if (marks++ > 1200) return
    const arrow = new T.ArrowHelper(
      dir.normalize(),
      start,
      len,
      c,
      Math.min(0.2, len * 0.4),
      Math.min(0.17, len * 0.4),
    )
    g.add(arrow)
    return arrow
  }
  const blockLayers = f.inventory || f.signal || f.logic || f.power || f.flow || f.machinery
  for (const p of parts) {
    if (p.kind === 'block' && !blockLayers) continue
    if (!included(p, f)) continue
    const k = simple(p.id),
      s = p.state,
      pos = center(p)
    const start = g.children.length
    if (isStorage(p)) {
      const active = !f.fillId || p.items.some((i) => i.id === f.fillId)
      if (f.inventory && active) {
        const key = JSON.stringify([known(p), p.items.map((i) => [i.id, i.count])])
        sprite(p, pos, key, () => itemCard(p, f.quantities, pack), 0.68, true)
      }
      if (f.signal && active) {
        const signal = measure(p, net.pairs.get(p)).signal
        sprite(
          p,
          pos.clone().addScaledVector(up, f.inventory ? 0.46 : 0.52),
          'S' + signal,
          () => label(signal === undefined ? '?' : String(signal), '#6240c6'),
          0.52,
          f.inventory,
        )
      }
    }
    if (p.kind === 'entity') {
      const e = p.nbt,
        rot = e.Rotation ?? [0, 0],
        yaw = (-Number(rot[0]) * Math.PI) / 180
      const velocity = p.velocity ?? e.Motion
      let arrow: T.ArrowHelper | undefined
      if (
        f.motion &&
        Array.isArray(velocity) &&
        velocity.length === 3 &&
        velocity.every(Number.isFinite)
      ) {
        const v = new T.Vector3(...velocity)
        const len = v.length()
        if (len > 0.00001 || p.velocity)
          arrow = line(
            pos,
            len ? v : new T.Vector3(0, 1, 0),
            Math.min(4, Math.max(0.45, len * 5)),
            0xec528c,
          )
        if (arrow) arrow.visible = len > 0.00001
      }
      if (f.arrows)
        line(
          pos.clone().addScaledVector(up, 0.25),
          new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
          0.85,
          0x35cec0,
        )
      const throwable = k === 'ender_pearl' || k === 'snowball' || k === 'egg'
      const obj = e.Item?.id ?? (throwable ? p.id : null)
      if (obj) {
        const drop = (k === 'item' || throwable) && pack?.icons2d.has(simple(obj))
        const icon = sprite(
          p,
          pos.clone().addScaledVector(up, k === 'item' ? 0.16 : throwable ? 0.125 : 0),
          'entity:' + obj,
          () => {
            const ctx = card(64, 64)
            glyph(ctx, obj, 0, 0, 64, pack)
            return ctx
          },
          k.includes('frame') ? 0.65 : 0.44,
          !drop || f.xray,
        )
        // Only replace the model if the sprite actually made it under the label limit.
        if (drop && icon) {
          texturedDrops.add(p)
          icon.userData.drop = true
        }
      }
      if (k === 'armor_stand')
        for (const [key, it] of Object.entries(equipment(e))) {
          const offset: Record<string, Vec> = {
            head: [0, 1.75, 0],
            chest: [0, 1.23, 0],
            legs: [0, 0.72, 0],
            feet: [0, 0.18, 0],
            mainhand: [-0.37, 0.85, 0],
            offhand: [0.37, 0.85, 0],
          }
          if (!it?.id || !offset[key]) continue
          const v = new T.Vector3(...offset[key])
            .applyAxisAngle(up, yaw)
            .multiplyScalar(e.Small ? 0.5 : 1)
          sprite(
            p,
            pos.clone().add(v),
            'equip:' + it.id,
            () => {
              const ctx = card(80, 80)
              glyph(ctx, it.id, 0, 0, 80, pack)
              return ctx
            },
            e.Small ? 0.2 : 0.36,
            true,
          )
        }
      if (p.velocity) {
        const attachments = g.children
          .slice(start)
          .map((obj) => ({ obj, offset: obj.position.clone().sub(pos) }))
        followers.set(p, () => {
          for (const { obj, offset } of attachments) obj.position.fromArray(p.pos).add(offset)
          if (arrow) {
            const v = new T.Vector3(...p.velocity!)
            const speed = v.length()
            arrow.visible = speed > 0.00001
            if (arrow.visible) {
              const len = Math.min(4, Math.max(0.45, speed * 5))
              arrow.setDirection(v.normalize())
              arrow.setLength(len, Math.min(0.2, len * 0.4), Math.min(0.17, len * 0.4))
            }
          }
        })
      }
    }
    const diode = k === 'repeater' || k === 'comparator'
    const machinery = ['observer', 'piston', 'sticky_piston'].includes(k)
    const logistics = ['hopper', 'dropper', 'dispenser'].includes(k)
    if ((f.logic && diode) || (f.machinery && machinery) || (f.flow && logistics)) {
      const d = directions[output(p)]
      if (d) {
        const dir = new T.Vector3(...d)
        const y = diode ? 0.34 : k === 'hopper' ? 0.56 : 1.025
        const origin = pos.clone().addScaledVector(up, y - 0.5)
        if (!dir.y) origin.addScaledVector(dir, -0.34)
        else origin.copy(pos).addScaledVector(dir, 0.52)
        line(origin, dir, 0.76, logistics ? 0x128edc : machinery ? 0xf59520 : 0xe63e5c)
      }
    }
    let text = ''
    if (f.logic && diode)
      text =
        k === 'repeater'
          ? (s.delay ?? '1') + (s.locked === 'true' ? ' L' : '')
          : s.mode === 'subtract'
            ? '−'
            : '≥'
    if (f.power && k === 'redstone_wire') text = s.power ?? '0'
    if (f.power && k === 'composter') text = s.level ?? '0'
    if (text) {
      const y = diode ? 0.54 : k === 'composter' ? 1.04 : 0.14
      const bg =
        k !== 'redstone_wire' ? '#27304c' : +text ? '#a5243c' : '#' + unpoweredDust.toString(16)
      sprite(p, pos.clone().addScaledVector(up, y - 0.5), bg + text, () => label(text, bg), 0.52)
    }
  }
  return { sprites, texturedDrops, followers }
}
