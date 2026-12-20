import * as T from 'three'
import type { Part } from './litematic.ts'
import type { Entry } from './region-model.ts'

export type Mark = { group: Part[]; match: boolean }
export function markers(rows: Entry[], marks: Mark[], current?: Mark) {
  const group = new T.Group()
  // One draw call for all region boundaries, and one for all repeated cells.
  const positions: number[] = [],
    tints: number[] = []
  for (const row of rows) {
    const color = new T.Color(row.color)
    for (let axis = 0; axis < 3; axis++)
      for (let corner = 0; corner < 4; corner++) {
        const p = [...row.min]
        for (let k = 1; k < 3; k++) {
          const j = (axis + k) % 3
          if (corner & (1 << (k - 1))) p[j] = row.max[j] + 1
        }
        positions.push(...p)
        p[axis] = row.max[axis] + 1
        positions.push(...p)
        for (let i = 0; i < 2; i++) tints.push(...color.toArray())
      }
  }
  function geometry(points: number[], rgb: number[]) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
    return g
  }
  const style = { transparent: true, depthWrite: false, depthTest: false, vertexColors: true }
  if (positions.length) {
    const lines = new T.LineSegments(
      geometry(positions, tints),
      new T.LineBasicMaterial({ ...style, opacity: 0.96 }),
    )
    lines.renderOrder = 10
    group.add(lines)
  }
  if (marks.length) {
    const points: number[] = [],
      rgb: number[] = []
    const same = new T.Color('#ff9c21'),
      conflict = new T.Color('#ed2751')
    for (const m of marks) {
      const [x, y, z] = m.group[0].pos
      points.push(x + 0.5, y + 0.5, z + 0.5)
      rgb.push(...(m.match ? same : conflict).toArray())
    }
    const dots = new T.Points(
      geometry(points, rgb),
      new T.PointsMaterial({ ...style, opacity: 0.85, size: 5, sizeAttenuation: false }),
    )
    dots.renderOrder = 11
    group.add(dots)
  }
  if (current) {
    const p = new T.Vector3(...current.group[0].pos)
    const box = new T.Box3Helper(
      new T.Box3(p, p.clone().addScalar(1)).expandByScalar(0.04),
      current.match ? 0xff9c21 : 0xe52047,
    )
    const material = box.material as T.LineBasicMaterial
    material.depthTest = material.depthWrite = false
    material.transparent = true
    box.renderOrder = 12
    group.add(box)
  }
  return group
}
