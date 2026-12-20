import { simple, type Part, type Vec } from './litematic.ts'
import type { Box } from './models.ts'

export function boatTexture(p: Part) {
  const k = simple(p.id)
  const match = /^(?:((?!chest_).+?)_)?(chest_)?(boat|raft)$/.exec(k)
  if (!match) return
  const wood = match[1] ?? p.nbt?.Type ?? (match[3] === 'raft' ? 'bamboo' : 'oak')
  return '@' + (match[2] ?? '') + 'boat/' + wood
}

export type Panel = { box: Box; uv: [number, number]; offset: Vec; rotation: Vec; mirror?: boolean }
export function panels(part: Part) {
  const stand = part.id === 'minecraft:armor_stand',
    n = part.nbt ?? {}
  const list: Panel[] = []
  const wood = 0xb2844e
  // The Java model uses downward Y and faces -Z. Convert each part's pivot
  // independently, before the entity yaw is applied in the scene.
  function panel(
    uv: [number, number],
    at: Vec,
    origin: Vec,
    size: Vec,
    angles: Vec = [0, 0, 0],
    mirror = false,
    color = wood,
  ) {
    const offset: Vec = [8 + at[0], (stand ? 24 : 6) - at[1], 8 - at[2]]
    const box: Box = [
      offset[0] + origin[0],
      offset[1] - origin[1] - size[1],
      offset[2] - origin[2] - size[2],
      ...size,
      color,
    ]
    list.push({ box, uv, offset, rotation: [angles[0], -angles[1], -angles[2]], mirror })
  }
  if (stand) {
    const pose = (key: string, fallback: Vec = [0, 0, 0]): Vec => {
      const a = n.Pose?.[key]
      return Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? (a as Vec) : fallback
    }
    const body = pose('Body')
    if (!n.NoBasePlate)
      panel(
        [0, 32],
        [0, 12, 0],
        [-6, 11, -6],
        [12, 1, 12],
        [0, -Number(n.Rotation?.[0] ?? 0), 0],
        false,
        0xbec6d4,
      )
    panel([8, 0], [-1.9, 12, 0], [-1, 0, -1], [2, 11, 2], pose('RightLeg', [1, 0, 1]))
    panel([40, 16], [1.9, 12, 0], [-1, 0, -1], [2, 11, 2], pose('LeftLeg', [-1, 0, -1]), true)
    panel([16, 0], [0, 0, 0], [-3, 3, -1], [2, 7, 2], body)
    panel([48, 16], [0, 0, 0], [1, 3, -1], [2, 7, 2], body)
    panel([0, 48], [0, 0, 0], [-4, 10, -1], [8, 2, 2], body)
    panel([0, 26], [0, 0, 0], [-6, 0, -1.5], [12, 3, 3], body)
    panel([0, 0], [0, 1, 0], [-1, -7, -1], [2, 7, 2], pose('Head'))
    if (n.ShowArms) {
      panel([24, 0], [-5, 2, 0], [-2, -2, -1], [2, 12, 2], pose('RightArm', [-15, 0, 10]))
      panel([32, 16], [5, 2, 0], [0, -2, -1], [2, 12, 2], pose('LeftArm', [-10, 0, -10]), true)
    }
    return list
  }
  const raft = part.id.endsWith('raft') || n.Type === 'bamboo'
  if (raft) {
    panel([0, 0], [0, -2.1, 1], [-14, -11, -4], [28, 20, 4], [90, 0, 0])
    panel([0, 0], [0, -2.1, 1], [-14, -9, -8], [28, 16, 4], [90, 0, 0])
  } else {
    panel([0, 0], [0, 3, 1], [-14, -9, -3], [28, 16, 3], [90, 0, 0])
    panel([0, 19], [-15, 4, 4], [-13, -7, -1], [18, 6, 2], [0, -90, 0])
    panel([0, 27], [15, 4, 0], [-8, -7, -1], [16, 6, 2], [0, 90, 0])
    panel([0, 35], [0, 4, -9], [-14, -7, -1], [28, 6, 2], [0, 180, 0])
    panel([0, 43], [0, 4, 9], [-14, -7, -1], [28, 6, 2])
  }
  for (const right of [false, true]) {
    const uv: [number, number] = raft ? [right ? 40 : 0, 24] : [62, right ? 20 : 0]
    const at: Vec = [3, raft ? -4 : -5, right ? -9 : 9]
    const y = 45 * Math.sin(1),
      angles: Vec = [-37.5, right ? 180 - y : y, 11.25]
    panel(uv, at, [-1, 0, -5], [2, 2, 18], angles)
    panel(uv, at, [right ? 0.001 : -1.001, -3, 8], [1, 6, 7], angles)
  }
  if (part.id.includes('chest')) {
    const dy = raft ? -5.1 : 0
    panel([0, 76], [-2, dy - 5, -6], [0, 0, 0], [12, 8, 12], [0, -90, 0])
    panel([0, 59], [-2, dy - 9, -6], [0, 0, 0], [12, 4, 12], [0, -90, 0])
    panel([0, 59], [-1, dy - 6, -1], [0, 0, 0], [2, 4, 1], [0, -90, 0])
  }
  return list
}
