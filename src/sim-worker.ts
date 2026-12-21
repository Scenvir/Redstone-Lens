import { DebuggerCore } from './tracing'
import type { LoadRequest, Request, SeekRequest, SeekResult } from './circuit'
import { scanSeeds } from './seed-scan'
import type { SeedScan } from './seed-options'
import { scanPositions, type Scan } from './scan'

import { traceTick } from './micro-replay'
import type { MicroQuery } from './micro'

let core = new DebuggerCore()
let source: Pick<LoadRequest, 'cells' | 'bodies'>
let candidate: { id: number; core: DebuggerCore } | undefined

function seek({ seekId, probes, replay, options }: SeekRequest) {
  const trial = new DebuggerCore()
  candidate = { id: seekId, core: trial }
  const work = trial.run({ type: 'load', ...source, probes, replay, options })
  function advance() {
    if (candidate?.core !== trial) return
    try {
      const deadline = performance.now() + 16
      do {
        const result = work.next()
        if (result.done) {
          self.postMessage({ ...result.value, seekId })
          return
        }
      } while (performance.now() < deadline)
      setTimeout(advance, 0)
    } catch (err) {
      self.postMessage({ seekId, error: String(err) })
    }
  }
  advance()
}

self.onmessage = ({
  data,
}: MessageEvent<Request | SeekRequest | SeekResult | Scan | SeedScan | MicroQuery>) => {
  try {
    if (data.type === 'seek') seek(data)
    else if (data.type === 'finishSeek') {
      if (candidate?.id !== data.seekId) return
      if (data.accept) core = candidate.core
      candidate = undefined
    } else if (data.type === 'micro') self.postMessage(traceTick(data))
    else if (data.type === 'seeds') {
      const report = scanSeeds(data, (completed) => self.postMessage({ completed }))
      self.postMessage({ report })
    } else if (data.type === 'scan') {
      for (const result of scanPositions(data)) self.postMessage(result)
    } else {
      if (data.type === 'load') source = { cells: data.cells, bodies: data.bodies }
      self.postMessage(core.request(data))
    }
  } catch (err) {
    self.postMessage({ error: String(err) })
  }
}
