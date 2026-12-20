import { requireSimulationSize } from './limits.ts'
import { component, describeCircuit, simulationParts } from './circuit.ts'
import { network } from './inspection.ts'
import type { Scene } from './litematic.ts'
import { bodySpecs, entityLimit, primedLimit } from './motion.ts'
import { pistonLayout } from './pistons.ts'

// The viewer and the script API must allocate the same block, entity and
// generated drop indices, including when regions overlap or heads are missing.
export function prepareSession(source: Scene, physics: boolean, transport: boolean) {
  requireSimulationSize(source.parts.length)
  const sourceParts = simulationParts(source)
  const parts = sourceParts.map((p) => ({ ...p, state: { ...p.state } }))
  const blocks = parts.filter((p) => p.kind === 'block')
  const entities = parts.filter((p) => p.kind === 'entity')
  const bodies = physics ? bodySpecs(entities) : []
  const net = network(parts)
  const spec = describeCircuit(blocks, net)
  spec.cells = pistonLayout(spec.cells)
  const tnt = spec.cells.some((c) => c.id === 'tnt')
  const eject =
    transport &&
    (bodies.some((b) => b.cargo) ||
      spec.cells.some(
        (c) => c.stock && (c.deployed || component(c.id) === 'dispenser' || c.id === 'crafter'),
      ))
  const capacity = physics && (tnt || eject) ? entityLimit + (tnt ? primedLimit : 0) : 0
  return { sourceParts, parts, blocks, entities, bodies, net, spec, capacity }
}
