// Sixteen independent production lines. A short start signal circulates
// through four repeaters with a combined delay of 30 game ticks.
import { fixture } from '../fixtures.mjs'
import { decode } from '../../src/litematic.ts'
import { prepareSession } from '../../src/session-setup.ts'
import { Circuit } from '../../src/simulator.ts'

export const lines = 16,
  pitch = 5,
  last = 400
export function machine(n = lines) {
  const parts = []
  for (let k = 0; k < n; k++) {
    const put = (x, y, z, id, state = {}) =>
      parts.push({
        id: 'minecraft:' + id,
        kind: 'block',
        pos: [x, y, z + pitch * k],
        state,
      })
    for (let x = 0; x <= 4; x++) for (let z = 1; z <= 3; z++) put(x, 0, z, 'smooth_stone')
    put(0, 1, 1, 'lever', { face: 'floor', facing: 'east', powered: 'false' })
    const dust = (x, z, links) =>
      put(x, 1, z, 'redstone_wire', {
        ...Object.fromEntries(
          ['north', 'east', 'south', 'west'].map((d) => [
            d,
            links.includes(d[0]) ? 'side' : 'none',
          ]),
        ),
        power: '0',
      })
    const rep = (x, z, facing, delay = '4') =>
      put(x, 1, z, 'repeater', { delay, facing, locked: 'false', powered: 'false' })
    dust(1, 1, 'wes')
    rep(2, 1, 'west')
    dust(3, 1, 'wes')
    rep(3, 2, 'north')
    dust(3, 3, 'nw')
    rep(2, 3, 'east')
    dust(1, 3, 'ne')
    rep(1, 2, 'south', '3')
    dust(4, 1, 'ew')
    put(5, 1, 1, 'piston', { facing: 'east', extended: 'false' })
    put(6, 1, 1, 'stone')
    put(6, 0, 1, 'observer', { facing: 'up', powered: 'false' })
    for (const [x, y, z] of [
      [6, 1, 0],
      [5, 1, 2],
      [7, 1, 2],
      [6, 0, 2],
      [6, 1, 3],
      [5, 2, 1],
      [7, 2, 1],
      [6, 2, 0],
      [6, 2, 2],
    ])
      put(x, y, z, 'glass')
    put(6, 1, 2, 'water', { level: '0' })
    put(6, 2, 1, 'lava', { level: '0' })
  }
  return { name: '十六路循环刷石机', parts, max: [18, 2, pitch * n - 1] }
}

export function setup(version = 5136, n = lines) {
  const file = fixture({ ...machine(n), version })
  const scene = decode(file.buffer)
  const { spec } = prepareSession(scene, true, true, true)
  const options = {
    dataVersion: version,
    waterFlow: { min: scene.min, max: scene.max },
    origin: [0, 128, 0],
  }
  const create = () => new Circuit(spec.cells, [], options)
  const levers = spec.cells.flatMap((c, i) => (c.id === 'lever' ? [i] : []))
  return { create, file, scene, levers }
}

export function javaPlan() {
  const { scene } = setup()
  const cells = scene.parts.map(({ id, pos, state }) => {
    const properties = Object.entries(state).map(([k, v]) => k + '=' + v)
    return { pos, spec: id + (properties.length ? '[' + properties + ']' : '') }
  })
  return { cells, lines, pitch, last }
}
