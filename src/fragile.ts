import { mechanics } from './vanilla.ts'

// Only act on a real displacement or support change. An incomplete projection
// may intentionally omit the blocks below an existing circuit.
const circuit =
  /^(?:redstone_wire|(?:redstone_|soul_|copper_)?(?:wall_)?torch|repeater|comparator|lever|[a-z_]+_button|tripwire_hook|snow|sugar_cane|dandelion)$/
const carpet =
  /^(?:white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_carpet$/
export const isCarpet = (id: string) => carpet.test(id)
export const floorCoral = (id: string) =>
  /^(?:dead_)?(?:tube|brain|bubble|fire|horn)_coral(?:_fan)?$/.test(id)
export function washed(id: string) {
  return circuit.test(id) || isCarpet(id) || id === 'tripwire'
}
export function popped(id: string) {
  return (
    circuit.test(id) ||
    id.endsWith('_pressure_plate') ||
    id === 'tripwire' ||
    id === 'ladder' ||
    id === 'scaffolding' ||
    (id.endsWith('_leaves') && mechanics().leaves.has(id))
  )
}
export function attached(id: string) {
  return (
    circuit.test(id) ||
    isCarpet(id) ||
    id.endsWith('_pressure_plate') ||
    id === 'ladder' ||
    /^(?:powered_|activator_|detector_)?rail$/.test(id)
  )
}
export function canShed(id: string) {
  return popped(id) || attached(id)
}
