// A single list for running and verifying the browser suite.
export function acceptanceSuite(jar, trio) {
  return [
    ['smoke'],
    ['micro-browser'],
    ['project'],
    ['draft-safety'],
    ['editing', jar],
    ['selection', jar],
    ['regions'],
    ['creative', jar],
    ['building', jar],
    ['flight-edit', jar, trio],
    ['junctions', jar],
    ['recording', trio],
    ['limits'],
    ['crafter'],
    ['dispensing'],
    ['placement'],
    ['portal'],
  ]
}
